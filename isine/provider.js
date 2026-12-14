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

router.use(function (req, res, next) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'X-Requested-With,content-type');
  res.setHeader('Access-Control-Allow-Credentials', true);
  next();
});

// ============================================================
// API MASTER PROVIDER
// Halaman admin: /manajemen_master/provider (?perusahaan_id= untuk provider satu perusahaan).
// Setiap provider terhubung ke perusahaan lewat provider.perusahaan_id.
// /list tetap terbuka: dipakai dropdown tiang/kabel, laporan & peta spasial.
// ============================================================
function getUser(req) {
  return (req.user && req.user[0]) ? req.user[0] : null;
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

// body: { provider, perusahaan_id } -> { data, kurang }
async function bacaForm(b) {
  var data = {
    provider: String(b.provider || '').trim(),
    perusahaan_id: String(b.perusahaan_id || '').trim()
  };
  var kurang = [];
  if (!data.provider) kurang.push('Nama provider wajib diisi');
  if (data.provider.length > 100) kurang.push('Nama provider maksimal 100 karakter');
  if (!data.perusahaan_id) {
    kurang.push('Perusahaan wajib dipilih');
  } else {
    var [ada] = await sql_enak.raw(`SELECT 1 FROM perusahaan WHERE perusahaan_id = ? AND deletedAt IS NULL`, [data.perusahaan_id]);
    if (!ada.length) kurang.push('Perusahaan tidak ditemukan');
  }
  return { data: data, kurang: kurang };
}

router.post('/insert', cek_admin, async function (req, res) {
  try {
    var f = await bacaForm(req.body || {});
    if (f.kurang.length) return gagal(res, f.kurang.join('\n'), 400);
    f.data.insertedAt = new Date();
    f.data.lastUpdateAt = new Date();
    var [id] = await sql_enak('provider').insert(f.data);
    res.json({ status: 200, message: 'sukses', data: { provider_id: id } });
  } catch (err) { gagal(res, err); }
});

// id dari URL (/edit/:id) atau body.provider_id
router.post('/edit/:id?', cek_admin, async function (req, res) {
  try {
    var id = req.params.id || (req.body && req.body.provider_id);
    if (!id) return gagal(res, 'ID provider wajib diisi', 400);
    var f = await bacaForm(req.body || {});
    if (f.kurang.length) return gagal(res, f.kurang.join('\n'), 400);
    f.data.lastUpdateAt = new Date();
    var n = await sql_enak('provider').where('provider_id', id).whereNull('deletedAt').update(f.data);
    if (!n) return gagal(res, 'Data tidak ditemukan', 404);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

// Soft delete: tiang/kabel yang merujuk provider ini tetap utuh
router.post('/hapus/:id', cek_admin, async function (req, res) {
  try {
    var n = await sql_enak('provider').where('provider_id', req.params.id).whereNull('deletedAt').update({ deletedAt: new Date() });
    if (!n) return gagal(res, 'Data tidak ditemukan', 404);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

// Kolom yang boleh dipakai untuk ORDER BY dari DataTables
var KOLOM_URUT = {
  provider: 'p.provider',
  nama_perusahaan: 'ps.nama_perusahaan',
  insertedAt: 'p.insertedAt',
  tanggal_dibuat: 'p.insertedAt'
};

// Format DataTables { draw, recordsTotal, recordsFiltered, data }.
// Tanpa start/length -> semua data (dropdown).
router.post('/list', async function (req, res) {
  try {
    var b = req.body || {};
    var dari = `FROM provider p LEFT JOIN perusahaan ps ON ps.perusahaan_id = p.perusahaan_id AND ps.deletedAt IS NULL
                WHERE p.deletedAt IS NULL`;
    var where = '';
    var value = [];

    if (b.search && b.search.value) {
      var cari = `%${b.search.value}%`;
      where += ` AND (p.provider LIKE ? OR ps.nama_perusahaan LIKE ?)`;
      value.push(cari, cari);
    }
    if (b.provider_id) { where += ` AND p.provider_id = ?`; value.push(b.provider_id); }
    if (b.perusahaan_id) { where += ` AND p.perusahaan_id = ?`; value.push(b.perusahaan_id); }

    var urut = `ORDER BY p.provider ASC`;
    if (b.order && b.columns && b.order[0] && b.columns[b.order[0].column]) {
      var kolom = KOLOM_URUT[b.columns[b.order[0].column].data];
      if (kolom) urut = `ORDER BY ${kolom} ${String(b.order[0].dir).toLowerCase() === 'desc' ? 'DESC' : 'ASC'}`;
    }

    var [[total]] = await sql_enak.raw(`SELECT COUNT(*) AS n FROM provider p WHERE p.deletedAt IS NULL`);
    var [[tersaring]] = await sql_enak.raw(`SELECT COUNT(*) AS n ${dari} ${where}`, value);

    var sql = `SELECT p.*, ps.nama_perusahaan,
                      DATE_FORMAT(p.insertedAt, '%d-%m-%Y') AS tanggal_dibuat,
                      DATE_FORMAT(p.insertedAt, '%Y-%m-%d') AS tanggal_dibuat_2
               ${dari} ${where} ${urut}`;
    var length = parseInt(b.length, 10);
    if (length > 0) {
      sql += ` LIMIT ?, ?`;
      value.push(parseInt(b.start, 10) || 0, length);
    }
    var [data] = await sql_enak.raw(sql, value);

    res.json({
      draw: parseInt(b.draw, 10) || 0,
      recordsTotal: total.n,
      recordsFiltered: tersaring.n,
      data: data
    });
  } catch (err) { gagal(res, err); }
});

module.exports = router;
