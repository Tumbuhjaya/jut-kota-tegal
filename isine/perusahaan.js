var express = require('express');
var router = express.Router();
var passport = require('passport')
  , bodyParser = require('body-parser')
  , cookieParser = require('cookie-parser');
var sql_enak = require('../database/mysql_enak.js').connection;

router.use(bodyParser.json());
router.use(bodyParser.urlencoded({ extended: true }));
router.use(cookieParser());
router.use(passport.initialize());
router.use(passport.session());

// ============================================================
// API MASTER PERUSAHAAN
// Halaman: /manajemen_master/perusahaan. Perusahaan tidak lagi terhubung ke user:
// data baru disimpan dengan id_user = NULL (id_user lama dibiarkan apa adanya).
// ============================================================
function getUser(req) {
  return (req.user && req.user[0]) ? req.user[0] : null;
}

// Login apa saja (dipakai dropdown perusahaan di halaman lain)
function cek_login(req, res, next) {
  if (req.isAuthenticated() && getUser(req)) return next();
  res.status(401).json({ status: 401, message: 'Unauthorized', data: [] });
}

// Hanya administrator (is_admin = 1)
function cek_admin(req, res, next) {
  var user = getUser(req);
  if (req.isAuthenticated() && user && Number(user.is_admin) === 1) return next();
  res.status(403).json({ status: 403, message: 'Khusus administrator', data: null });
}

function gagal(res, err, status) {
  if (err) console.log(err);
  res.status(status || 500).json({ status: status || 500, message: (err && err.message) || err || 'gagal', data: null });
}

// body: { nama_perusahaan, nama_direktur, alamat, no_telepon, email } -> { data, kurang }
function bacaForm(b) {
  var data = {
    nama_perusahaan: String(b.nama_perusahaan || '').trim(),
    nama_direktur: String(b.nama_direktur || '').trim() || null,
    alamat: String(b.alamat || '').trim() || null,
    no_telepon: String(b.no_telepon || '').trim() || null,
    email: String(b.email || '').trim() || null
  };
  var kurang = [];
  if (!data.nama_perusahaan) kurang.push('Nama perusahaan wajib diisi');
  if (data.nama_perusahaan.length > 150) kurang.push('Nama perusahaan maksimal 150 karakter');
  if (data.nama_direktur && data.nama_direktur.length > 200) kurang.push('Nama direktur maksimal 200 karakter');
  if (data.no_telepon && !/^[0-9+()\- ]{1,20}$/.test(data.no_telepon)) kurang.push('No. telepon tidak valid (maks. 20 karakter)');
  if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) kurang.push('Format email tidak valid');
  if (data.email && data.email.length > 100) kurang.push('Email maksimal 100 karakter');
  return { data: data, kurang: kurang };
}

// ?id= / ?perusahaan_id= -> satu data
async function list(req, res) {
  try {
    var q = Object.assign({}, req.query, req.body);
    var id = q.perusahaan_id || q.id;
    var sql = `SELECT p.perusahaan_id, p.nama_perusahaan, p.nama_direktur, p.alamat, p.no_telepon, p.email,
                      DATE_FORMAT(p.insertedAt,'%d-%m-%Y') AS tanggal
                 FROM perusahaan p WHERE p.deletedAt IS NULL`;
    var val = [];
    if (id) { sql += ` AND p.perusahaan_id = ?`; val.push(id); }
    var [data] = await sql_enak.raw(sql + ` ORDER BY p.nama_perusahaan ASC`, val);
    res.json({ status: 200, message: 'sukses', data: data });
  } catch (err) { gagal(res, err); }
}
router.get('/list', cek_login, list);
router.post('/list', cek_login, list);

router.post('/insert', cek_admin, async function (req, res) {
  try {
    var f = bacaForm(req.body || {});
    if (f.kurang.length) return gagal(res, f.kurang.join('\n'), 400);
    f.data.id_user = null;
    f.data.insertedAt = new Date();
    f.data.lastUpdateAt = new Date();
    var [id] = await sql_enak('perusahaan').insert(f.data);
    res.json({ status: 200, message: 'sukses', data: { perusahaan_id: id } });
  } catch (err) { gagal(res, err); }
});

// id dari URL (/edit/:id) atau body.perusahaan_id
router.post('/edit/:id?', cek_admin, async function (req, res) {
  try {
    var id = req.params.id || (req.body && req.body.perusahaan_id);
    if (!id) return gagal(res, 'ID perusahaan wajib diisi', 400);
    var f = bacaForm(req.body || {});
    if (f.kurang.length) return gagal(res, f.kurang.join('\n'), 400);
    f.data.lastUpdateAt = new Date();
    var n = await sql_enak('perusahaan').where('perusahaan_id', id).whereNull('deletedAt').update(f.data);
    if (!n) return gagal(res, 'Data tidak ditemukan', 404);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

// Soft delete: data perizinan/provider yang merujuk perusahaan ini tetap utuh
router.post('/hapus/:id', cek_admin, async function (req, res) {
  try {
    var n = await sql_enak('perusahaan').where('perusahaan_id', req.params.id).whereNull('deletedAt').update({ deletedAt: new Date() });
    if (!n) return gagal(res, 'Data tidak ditemukan', 404);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

module.exports = router;
