var connection = require('../database').connection;
var express = require('express');
var router = express.Router();
var passport = require('passport')
  , LocalStrategy = require('passport-local').Strategy
  , static = require('serve-static')
  , bodyParser = require('body-parser')
  , cookieParser = require('cookie-parser')
  , path = require('path')
  ,  sha1 = require('sha1');
  var sql_enak = require('../database/mysql_enak.js').connection;
  var cek_login = require('./login').cek_login;
  var cek_login_google = require('./login').cek_login_google;
  var cek_login_all = require('./login').cek_login_all;

  var dbgeo = require("dbgeo");
  var multer = require("multer");
  var st = require('knex-postgis')(sql_enak);
  var deasync = require('deasync');
  path.join(__dirname, '/public/foto')
  router.use(bodyParser.json());
  router.use(bodyParser.urlencoded({ extended: true }));

  router.use(cookieParser() );
  router.use(passport.initialize());
  router.use(passport.session());
  router.use(function (req, res, next) {

    // Website you wish to allow to connect
    res.setHeader('Access-Control-Allow-Origin', '*');

    // Request methods you wish to allow
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS, PUT, PATCH, DELETE');

    // Request headers you wish to allow
    res.setHeader('Access-Control-Allow-Headers', 'X-Requested-With,content-type');

    // Set to true if you need the website to include cookies in the requests sent
    // to the API (e.g. in case you use sessions)
    res.setHeader('Access-Control-Allow-Credentials', true);

    // Pass to next layer of middleware
    next();
});
// middleware that is specific to this router
router.use(function timeLog(req, res, next) {
  console.log('Time: ', Date.now());
  next();
});

var storage = multer.diskStorage({
  destination: function (req, file, cb) {
    // folder foto di-gitignore, buat bila belum ada
    require('fs').mkdirSync('public/foto', { recursive: true })
    cb(null, 'public/foto/')
  },
  filename: function (req, file, cb) {
    cb(null, Date.now()+'-'+file.originalname)
  }
})

var upload = multer({ storage: storage })

//start-------------------------------------
function gagal(res, err, status) {
  if (err) console.log(err);
  res.status(status || 500).json({ status: status || 500, message: (err && err.message) || err || 'gagal', data: null });
}

// Nama provider disimpan juga sebagai teks (kolom provider) seperti data survey
async function namaProvider(provider_id) {
  if (!provider_id) return null;
  var [p] = await sql_enak.raw(`SELECT provider FROM provider WHERE provider_id = ?`, [provider_id]);
  return p[0] ? p[0].provider : null;
}

router.get('/', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_tiang/list'); 
});

router.get('/insert', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_tiang/insert'); 
});

router.get('/edit/:id', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_tiang/edit', { id: parseInt(req.params.id) || 0 }); 
});

router.get('/import_data', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_tiang/import_data'); 
});

router.get('/detail/:id', cek_login_all, async function(req, res) {
  try {
    var [data] = await sql_enak.raw(
      `SELECT id, kode_ruas, kode_gps, jumlah_tia, provider, t_k30cm, t_l30cm, kd_foto_1, kd_foto_2, kd_foto_3,
              kondisi, ciri_tiang, surveyor, kd_kec, kd_kel, provider_id, ST_X(SHAPE) AS lng, ST_Y(SHAPE) AS lat
         FROM tiang WHERE id = ? AND deletedAt IS NULL`,
      [req.params.id]
    );
    if (!data[0]) return gagal(res, 'Data tidak ditemukan', 404);
    res.json({ status: 200, data: data[0] });
  } catch (err) { gagal(res, err); }
});

// Tambah (tanpa id) / edit (dengan id) tiang; lokasi dari lat & lng, foto opsional
router.post('/simpan', cek_login_all, upload.fields([{ name: 'kd_foto_1' }, { name: 'kd_foto_2' }, { name: 'kd_foto_3' }]), async function(req, res) {
  try {
    var b = req.body;
    var lat = parseFloat(b.lat), lng = parseFloat(b.lng);
    if (isNaN(lat) || isNaN(lng)) return gagal(res, 'Lokasi tiang belum ditentukan di peta', 400);
    if (['t_k30cm', 't_l30cm'].indexOf(b.kategori) < 0) return gagal(res, 'Kategori diameter tiang wajib dipilih', 400);

    var kolom = {
      kode_ruas: b.kode_ruas || null,
      kode_gps: b.kode_gps || null,
      jumlah_tia: Math.max(1, parseInt(b.jumlah_tia) || 1),
      provider_id: parseInt(b.provider_id) || null,
      provider: await namaProvider(b.provider_id),
      t_k30cm: b.kategori === 't_k30cm' ? 't_k30cm' : null,
      t_l30cm: b.kategori === 't_l30cm' ? 't_l30cm' : null,
      kondisi: b.kondisi || null,
      ciri_tiang: b.ciri_tiang || null,
      surveyor: b.surveyor || null,
      kd_kec: parseInt(b.kd_kec) || null,
      kd_kel: parseInt(b.kd_kel) || null
    };
    ['kd_foto_1', 'kd_foto_2', 'kd_foto_3'].forEach(function (f) {
      if (req.files && req.files[f]) kolom[f] = req.files[f][0].filename;
    });
    var titik = 'POINT(' + lng + ' ' + lat + ')';
    var set = Object.keys(kolom);
    var nilai = set.map(function (k) { return kolom[k]; });

    var id = parseInt(b.id);
    if (id) {
      await sql_enak.raw(
        `UPDATE tiang SET SHAPE = ST_GeomFromText(?, 1), ${set.map(function (k) { return k + ' = ?'; }).join(', ')}, lastUpdateAt = NOW()
          WHERE id = ? AND deletedAt IS NULL`,
        [titik].concat(nilai, [id])
      );
    } else {
      var [hasil] = await sql_enak.raw(
        `INSERT INTO tiang (SHAPE, ${set.join(', ')}, insertedAt, lastUpdateAt)
         VALUES (ST_GeomFromText(?, 1), ${set.map(function () { return '?'; }).join(', ')}, NOW(), NOW())`,
        [titik].concat(nilai)
      );
      id = hasil.insertId;
    }
    // Kecamatan/kelurahan kosong -> diambil dari poligon kelurahan yang memuat titik
    await sql_enak.raw(
      `UPDATE tiang t JOIN kelurahan kl ON ST_Contains(kl.SHAPE, t.SHAPE)
          SET t.kd_kec = IFNULL(t.kd_kec, kl.kec_id), t.kd_kel = IFNULL(t.kd_kel, kl.id)
        WHERE t.id = ? AND (t.kd_kec IS NULL OR t.kd_kel IS NULL)`,
      [id]
    );
    res.json({ status: 200, message: 'sukses', data: { id: id } });
  } catch (err) { gagal(res, err); }
});

router.get('/hapus/:id', cek_login_all, async function(req, res) {
  try {
    await sql_enak.raw(`UPDATE tiang SET deletedAt = NOW() WHERE id = ? AND deletedAt IS NULL`, [req.params.id]);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

module.exports = router;
