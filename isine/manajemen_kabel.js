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
var KATEGORI_KABEL = ['jr_btk15cm', 'jr_btl15cm', 'jr_atk15cm', 'jr_atl15cm'];
// LINESTRING(lng lat, lng lat, ...) minimal 2 titik
var WKT_KABEL = /^LINESTRING\s*\(\s*-?\d+(\.\d+)?\s+-?\d+(\.\d+)?(\s*,\s*-?\d+(\.\d+)?\s+-?\d+(\.\d+)?)+\s*\)$/i;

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
  res.render('content-backoffice/manajemen_kabel/list'); 
});

router.get('/insert', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_kabel/insert'); 
});

router.get('/edit/:id', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_kabel/edit', { id: parseInt(req.params.id) || 0 }); 
});

router.get('/import_data', cek_login_all, function(req, res) {
  res.render('content-backoffice/manajemen_kabel/import_data'); 
});

router.get('/detail/:id', cek_login_all, async function(req, res) {
  try {
    var [data] = await sql_enak.raw(
      `SELECT id, kode_ruas, kode_gps_p, kode_gps_u, provider, ciri_kabel, jumlah, panjang,
              jr_btk15cm, jr_btl15cm, jr_atk15cm, jr_atl15cm, kode_foto, kode_fot_1, surveyor,
              kd_kec, kd_kel, provider_id, ST_AsGeoJSON(SHAPE) AS geojson
         FROM kabel WHERE id = ? AND deletedAt IS NULL`,
      [req.params.id]
    );
    if (!data[0]) return gagal(res, 'Data tidak ditemukan', 404);
    if (typeof data[0].geojson === 'string') data[0].geojson = JSON.parse(data[0].geojson);
    res.json({ status: 200, data: data[0] });
  } catch (err) { gagal(res, err); }
});

// Tambah (tanpa id) / edit (dengan id) kabel; jalur dari wkt LINESTRING, foto opsional
router.post('/simpan', cek_login_all, upload.fields([{ name: 'kode_foto' }, { name: 'kode_fot_1' }]), async function(req, res) {
  try {
    var b = req.body;
    if (!WKT_KABEL.test(String(b.wkt || ''))) return gagal(res, 'Jalur kabel belum digambar di peta (minimal 2 titik)', 400);
    if (KATEGORI_KABEL.indexOf(b.kategori) < 0) return gagal(res, 'Kategori kabel wajib dipilih', 400);

    var kolom = {
      kode_ruas: b.kode_ruas || null,
      kode_gps_p: b.kode_gps_p || null,
      kode_gps_u: b.kode_gps_u || null,
      provider_id: parseInt(b.provider_id) || 0,
      provider: await namaProvider(b.provider_id),
      ciri_kabel: b.ciri_kabel || null,
      jumlah: Math.max(1, parseInt(b.jumlah) || 1),
      panjang: Math.max(0, parseFloat(b.panjang) || 0),
      surveyor: b.surveyor || null,
      kd_kec: parseInt(b.kd_kec) || null,
      kd_kel: parseInt(b.kd_kel) || null
    };
    KATEGORI_KABEL.forEach(function (k) { kolom[k] = b.kategori === k ? k : null; });
    ['kode_foto', 'kode_fot_1'].forEach(function (f) {
      if (req.files && req.files[f]) kolom[f] = req.files[f][0].filename;
    });
    var set = Object.keys(kolom);
    var nilai = set.map(function (k) { return kolom[k]; });

    var id = parseInt(b.id);
    if (id) {
      await sql_enak.raw(
        `UPDATE kabel SET SHAPE = ST_GeomFromText(?, 1), ${set.map(function (k) { return k + ' = ?'; }).join(', ')}, lastUpdateAt = NOW()
          WHERE id = ? AND deletedAt IS NULL`,
        [b.wkt].concat(nilai, [id])
      );
    } else {
      var [hasil] = await sql_enak.raw(
        `INSERT INTO kabel (SHAPE, ${set.join(', ')}, insertedAt, lastUpdateAt)
         VALUES (ST_GeomFromText(?, 1), ${set.map(function () { return '?'; }).join(', ')}, NOW(), NOW())`,
        [b.wkt].concat(nilai)
      );
      id = hasil.insertId;
    }
    // Kecamatan/kelurahan kosong -> diambil dari poligon kelurahan yang memuat titik awal kabel
    await sql_enak.raw(
      `UPDATE kabel k JOIN kelurahan kl ON ST_Contains(kl.SHAPE, ST_StartPoint(k.SHAPE))
          SET k.kd_kec = IFNULL(k.kd_kec, kl.kec_id), k.kd_kel = IFNULL(k.kd_kel, kl.id)
        WHERE k.id = ? AND (k.kd_kec IS NULL OR k.kd_kel IS NULL)`,
      [id]
    );
    res.json({ status: 200, message: 'sukses', data: { id: id } });
  } catch (err) { gagal(res, err); }
});

router.get('/hapus/:id', cek_login_all, async function(req, res) {
  try {
    await sql_enak.raw(`UPDATE kabel SET deletedAt = NOW() WHERE id = ? AND deletedAt IS NULL`, [req.params.id]);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

module.exports = router;
