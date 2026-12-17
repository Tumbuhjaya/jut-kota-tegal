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
var fs = require('fs');
var sql_enak = require('../database/mysql_enak.js').connection;
var cek_login = require('./login').cek_login;
var cek_login_google = require('./login').cek_login_google;
var cek_vendor = require('./dashboard_vendor.js').cek_vendor;
var helper = require('../helpper/permohonan.js');
var tahapan = require('../helpper/tahapan_perizinan.js');
var dbgeo = require("dbgeo");
var multer = require("multer");
var svgCaptcha = require('svg-captcha');
var st =require('knex-postgis')(sql_enak);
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
    cb(null, 'public/foto/')
  },
  filename: function (req, file, cb) {
    cb(null, Date.now()+'-'+file.originalname)
  }
})

var upload = multer({ storage: storage })

//start-------------------------------------
router.get('/login', function(req, res) {
  res.render('content/login_pemohon'); 
});

// ---------------- daftar akun vendor (is_admin = 3) ----------------
// Captcha disimpan terpisah dari captcha login agar dua tab tidak saling menimpa
function captchaDaftar(req) {
  var captcha = svgCaptcha.createMathExpr({ mathMin: 1, mathMax: 9, mathOperator: '+' });
  req.session.captcha_daftar = captcha.text;
  return captcha;
}

// Sama dengan syarat password di LocalStrategy (isine/login.js) agar akun bisa langsung login:
// angka 1-9, huruf besar, huruf kecil, dan karakter lain
function passwordValid(pwd) {
  var ada = { angka: 0, besar: 0, kecil: 0, lain: 0 };
  for (var i = 0; i < pwd.length; i++) {
    var c = pwd.charCodeAt(i);
    if (c >= 49 && c <= 57) ada.angka++;
    else if (c >= 65 && c <= 90) ada.besar++;
    else if (c >= 97 && c <= 122) ada.kecil++;
    else ada.lain++;
  }
  return pwd.length >= 8 && ada.angka && ada.besar && ada.kecil && ada.lain;
}

router.get('/daftar_akun', function(req, res) {
  res.render('content/daftar_akun', { captcha: captchaDaftar(req) });
});

router.get('/daftar_akun/captcha', function(req, res) {
  res.type('svg').send(captchaDaftar(req).data);
});

// body: { username, password, konfirmasi_password, fullname, alamat, telp, email, captcha }
router.post('/daftar_akun', async function(req, res) {
  var b = req.body || {};
  var data = {
    username: String(b.username || '').trim(),
    fullname: String(b.fullname || '').trim(),
    alamat: String(b.alamat || '').trim(),
    telp: String(b.telp || '').trim(),
    email: String(b.email || '').trim()
  };
  var password = String(b.password || '');
  var kurang = [];
  if (!req.session.captcha_daftar || String(b.captcha || '').trim() !== String(req.session.captcha_daftar)) kurang.push('Captcha salah');
  if (!/^[A-Za-z0-9_.]{4,50}$/.test(data.username)) kurang.push('Username 4-50 karakter, hanya huruf, angka, titik dan garis bawah');
  if (!passwordValid(password)) kurang.push('Password minimal 8 karakter dan harus mengandung huruf besar, huruf kecil, angka (1-9) dan karakter khusus');
  if (password !== String(b.konfirmasi_password || '')) kurang.push('Konfirmasi password tidak sama');
  if (!data.fullname) kurang.push('Nama vendor wajib diisi');
  if (!data.alamat) kurang.push('Alamat vendor wajib diisi');
  if (!/^[0-9+\-\s()]{6,20}$/.test(data.telp)) kurang.push('No. telepon tidak valid');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) kurang.push('Email tidak valid');

  // captcha sekali pakai: setiap percobaan wajib captcha baru
  var captcha = captchaDaftar(req);
  if (kurang.length) return res.status(400).json({ status: 400, message: kurang.join('\n'), data: { captcha: captcha.data } });

  try {
    var [ada] = await sql_enak.raw(`SELECT id_user, status_verifikasi FROM user WHERE username = ? LIMIT 1`, [data.username]);
    if (ada.length && ada[0].status_verifikasi !== 'ditolak') return res.status(400).json({ status: 400, message: 'Username sudah dipakai', data: { captcha: captcha.data } });
    // Pendaftaran yang ditolak boleh mendaftar ulang dengan username yang sama: akun lama diganti nama & dihapus
    if (ada.length) {
      await sql_enak.raw(`UPDATE user SET username = CONCAT(username, '#', id_user), deleted = 1, updated = NOW() WHERE id_user = ?`, [ada[0].id_user]);
    }
    // Akun belum bisa dipakai sampai diverifikasi admin (manajemen_users/pendaftaran_akun)
    await sql_enak.raw(
      `INSERT INTO user (username, pwd, is_admin, jenis_vendor, fullname, alamat, telp, email, status_verifikasi, created_date, updated)
       VALUES (?, ?, 3, 'outsource', ?, ?, ?, ?, 'menunggu', NOW(), NOW())`,
      [data.username, sha1(password), data.fullname, data.alamat, data.telp, data.email]
    );
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) {
    console.log(err);
    res.status(500).json({ status: 500, message: 'Gagal mendaftar, silakan coba lagi', data: { captcha: captcha.data } });
  }
});

router.get('/shortcut', function(req, res) {
  res.render('content/shortcut_perizinan'); 
});


// ============================================================
// PERMOHONAN IZIN — jaringan utilitas (/jaringan_utilitas) & reklame (/reklame) oleh vendor (is_admin = 3)
// Admin (is_admin = 1) memakai halaman yang sama untuk mengisi atas nama vendor.
// Alur: daftar permohonan -> ruas jalan (provider* + syarat + baris ruas)
//       -> digitasi per ruas (utilitas: tiang / kabel, reklame: titik) -> ajukan -> diproses admin
// *reklame tanpa provider & retribusi. Lihat helper.JENIS_IZIN.
// ============================================================

function getUser(req) {
  return (req.user && req.user[0]) ? req.user[0] : null;
}

function isAdmin(req) {
  return Number(getUser(req).is_admin) === 1;
}

// Vendor, atau admin yang mengisi atas nama vendor
function cek_pemohon(req, res, next) {
  var user = getUser(req);
  if (req.isAuthenticated() && user && Number(user.is_admin) === 1) return next();
  cek_vendor(req, res, next);
}

// Vendor dibatasi ke permohonannya sendiri; admin boleh semua (null = tanpa filter)
function idPemilik(req) {
  return isAdmin(req) ? null : getUser(req).id_user;
}

function gagal(res, err, status) {
  if (err) console.log(err);
  res.status(status || 500).json({ status: status || 500, message: (err && err.message) || err || 'gagal', data: null });
}

// Daftarkan seluruh rute pemohon untuk satu jenis izin
function rutePermohonan(kode_jenis) {
var JENIS = helper.jenisIzin(kode_jenis);
var JU = '/' + JENIS.kode;
var BASE_BO = JENIS.url_backoffice;
// Komponen retribusi per ruas; reklame tanpa retribusi
var KOMPONEN = JENIS.komponen;
var JENIS_DOKUMEN = helper.jenisDokumen(JENIS.kode);

// Halaman pemohon memakai view jaringan_utilitas: base = awalan URL, jenis_izin = konfigurasi jenis
router.use(JU, function (req, res, next) {
  res.locals.base = '/perizinan' + JU;
  res.locals.jenis_izin = JENIS;
  next();
});

// Permohonan milik vendor yang login (admin: permohonan mana pun); 404 jika tidak ada
async function ambilMilik(req, res, wajibBisaUbah) {
  var p = await helper.getPermohonan(req.params.id_permohonan, idPemilik(req), JENIS.kode);
  if (!p) { gagal(res, 'Permohonan tidak ditemukan', 404); return null; }
  if (wajibBisaUbah && !helper.bisaUbah(p, isAdmin(req))) { gagal(res, 'Permohonan sudah diajukan / diproses dan tidak bisa diubah', 400); return null; }
  if (wajibBisaUbah && !isAdmin(req) && !helper.providerTerverifikasi(p)) { gagal(res, JENIS.pakai_provider ? 'Provider belum diverifikasi admin' : 'Dokumen persyaratan belum diverifikasi admin', 400); return null; }
  return p;
}

async function ambilRuasMilik(req, res, wajibBisaUbah) {
  var p = await ambilMilik(req, res, wajibBisaUbah);
  if (!p) return null;
  var [rows] = await sql_enak.raw(
    `SELECT r.*, mr.nm_ruas, mr.no FROM permohonan_ruas r LEFT JOIN master_retribusi mr ON mr.id = r.ruas_id
      WHERE r.permohonan_ruas_id = ? AND r.permohonan_id = ? AND r.deletedAt IS NULL`,
    [req.params.id_ruas, p.permohonan_id]
  );
  if (!rows.length) { gagal(res, 'Ruas tidak ditemukan', 404); return null; }
  return { permohonan: p, ruas: rows[0] };
}

// Locals bersama halaman pengisian: tujuan tombol kembali & info "atas nama vendor" untuk admin
async function localsPengisian(req, p) {
  var atas_nama = null;
  if (isAdmin(req)) {
    var [v] = await sql_enak.raw(`SELECT fullname, username FROM user WHERE id_user = ?`, [p.id_user]);
    atas_nama = v[0] ? (v[0].fullname || v[0].username) : '-';
  }
  var [prov] = await sql_enak.raw(`SELECT provider FROM provider WHERE provider_id = ?`, [p.provider_id || 0]);
  return {
    user: getUser(req),
    permohonan: p,
    nama_provider: prov[0] ? prov[0].provider : null,
    provider_ok: helper.providerTerverifikasi(p),
    bisa_isi_awal: helper.bisaIsiAwal(p),
    bisa_ubah: helper.bisaUbah(p),
    atas_nama: atas_nama,
    kode_wilayah: helper.KODE_WILAYAH,
    komponen: KOMPONEN,
    url_kembali:isAdmin(req) ? BASE_BO : '/perizinan' + JU
  };
}

// ---------------- VIEW ----------------
router.get(JU, cek_pemohon, function (req, res) {
  if (isAdmin(req)) return res.redirect(BASE_BO);
  res.render('content/jaringan_utilitas/dashboard', { user: getUser(req) });
});

// Tombol "Tambah Data": buat draft lalu langsung ke halaman ruas jalan.
// Admin mengisi lewat halaman backoffice (BASE_BO/insert).
router.get(JU + '/baru', cek_pemohon, async function (req, res) {
  if (isAdmin(req)) return res.redirect(BASE_BO + '/insert?id_user=' + encodeURIComponent(req.query.id_user || ''));
  try {
    var user = getUser(req);
    var id = await helper.buatDraft(user, user.id_user, JENIS.kode);
    res.redirect('/perizinan' + JU + '/ruas_jalan/' + id);
  } catch (err) {
    console.log(err);
    res.redirect('/perizinan' + JU);
  }
});

router.get(JU + '/ruas_jalan/:id_permohonan', cek_pemohon, async function (req, res) {
  if (isAdmin(req)) return res.redirect(BASE_BO + '/edit/' + req.params.id_permohonan);
  var p = await helper.getPermohonan(req.params.id_permohonan, idPemilik(req), JENIS.kode);
  if (!p) return res.redirect(isAdmin(req) ? BASE_BO : '/perizinan' + JU);
  var locals = await localsPengisian(req, p);
  locals.jenis_dokumen = JENIS_DOKUMEN;
  res.render('content/jaringan_utilitas/ruas_jalan', locals);
});

function viewDigitasi(jenis) {
  return async function (req, res) {
    if (isAdmin(req)) return res.redirect(BASE_BO + '/' + jenis + '/' + req.params.id_permohonan + '/' + req.params.id_ruas);
    var p = await helper.getPermohonan(req.params.id_permohonan, idPemilik(req), JENIS.kode);
    if (!p) return res.redirect(isAdmin(req) ? BASE_BO : '/perizinan' + JU);
    var [ruas] = await sql_enak.raw(
      `SELECT r.permohonan_ruas_id, r.ruas_id, mr.nm_ruas FROM permohonan_ruas r
         LEFT JOIN master_retribusi mr ON mr.id = r.ruas_id
        WHERE r.permohonan_ruas_id = ? AND r.permohonan_id = ? AND r.deletedAt IS NULL`,
      [req.params.id_ruas, p.permohonan_id]
    );
    if (!ruas.length) return res.redirect('/perizinan' + JU + '/ruas_jalan/' + p.permohonan_id);
    // Jalan Lain hanya punya titik dummy: peta tidak di-zoom ke sana
    if (ruas[0].nm_ruas === helper.NAMA_RUAS_LAIN) ruas[0].ruas_id = null;
    var locals = await localsPengisian(req, p);
    locals.ruas = ruas[0];
    locals.jenis = jenis;
    locals.kategori = helper.kategoriDigitasi(jenis);
    res.render('content/jaringan_utilitas/' + (jenis === 'kabel' ? 'kabel' : 'tiang'), locals);
  };
}
JENIS.digitasi.forEach(function (jenis) {
  router.get(JU + '/ruas_jalan/' + jenis + '/:id_permohonan/:id_ruas', cek_pemohon, viewDigitasi(jenis));
});

// SK untuk pemohon: file SK bertanda tangan yang diupload admin (bukan draft cetak)
router.get(JU + '/cetak_sk/:id_permohonan', cek_pemohon, async function (req, res) {
  try {
    var p = await helper.getPermohonan(req.params.id_permohonan, idPemilik(req), JENIS.kode);
    if (!p || p.status !== 'disetujui' || !p.file_sk) return res.status(404).send('SK belum tersedia');
    tahapan.kirimFile(res, p.file_sk, p.nama_asli_sk, true);
  } catch (err) { gagal(res, err); }
});

// ---------------- Kelengkapan persyaratan persetujuan prinsip ----------------
// Link halaman ini dikirim lewat email saat persetujuan prinsip TTD diupload admin.
// Pemohon mengirim satu file ZIP; admin memverifikasi dari menu Persetujuan Prinsip.
function bisaKirimPersyaratan(p, pp) {
  return p.status === 'diajukan' && p.tahap === 'verifikasi_persyaratan' && !!(pp && pp.file_ttd);
}

router.get(JU + '/persyaratan/:id_permohonan', cek_pemohon, async function (req, res) {
  if (isAdmin(req)) return res.redirect(BASE_BO + '/persetujuan_prinsip');
  var p = await helper.getPermohonan(req.params.id_permohonan, idPemilik(req), JENIS.kode);
  if (!p) return res.redirect('/perizinan' + JU);
  var pp = await tahapan.getPersetujuan(p.permohonan_id);
  var [prov] = await sql_enak.raw(`SELECT provider FROM provider WHERE provider_id = ?`, [p.provider_id]);
  res.render('content/jaringan_utilitas/persyaratan', {
    user: getUser(req),
    permohonan: p,
    provider: prov[0] ? prov[0].provider : '-',
    persetujuan: pp,
    bisa_kirim: bisaKirimPersyaratan(p, pp),
    maks_mb: tahapan.MAKS_MB_PERSYARATAN
  });
});

router.post(JU + '/api/persyaratan/:id_permohonan', cek_vendor, tahapan.upload_persyaratan, async function (req, res) {
  var file = req.files && req.files.file && req.files.file[0];
  try {
    if (!file) return gagal(res, 'File ZIP persyaratan wajib dipilih', 400);
    var p = await helper.getPermohonan(req.params.id_permohonan, getUser(req).id_user, JENIS.kode);
    var pp = p && await tahapan.getPersetujuan(p.permohonan_id);
    if (!p || !bisaKirimPersyaratan(p, pp)) {
      tahapan.hapusFile(file.filename);
      return gagal(res, p ? 'Permohonan tidak sedang menunggu kelengkapan persyaratan' : 'Permohonan tidak ditemukan', p ? 400 : 404);
    }
    await tahapan.simpanPersyaratanPemohon(p.permohonan_id, file);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) {
    if (file) tahapan.hapusFile(file.filename);
    gagal(res, err);
  }
});

// Persetujuan prinsip bertanda tangan & ZIP yang sudah dikirim (milik vendor sendiri)
router.get(JU + '/persyaratan/file/:jenis/:id_permohonan', cek_vendor, async function (req, res) {
  try {
    var p = await helper.getPermohonan(req.params.id_permohonan, getUser(req).id_user, JENIS.kode);
    var pp = p && await tahapan.getPersetujuan(p.permohonan_id);
    if (!pp) return res.status(404).send('Persetujuan prinsip tidak ditemukan');
    if (req.params.jenis === 'zip') return tahapan.kirimFile(res, pp.file_persyaratan, pp.nama_asli_persyaratan);
    tahapan.kirimFile(res, pp.file_ttd, pp.nama_asli_ttd);
  } catch (err) { gagal(res, err); }
});

// ---------------- API: master ----------------
// Daftar provider hanya untuk admin; pemohon mengetik nama provider lalu dipilihkan admin
router.get(JU + '/api/provider', cek_pemohon, async function (req, res) {
  if (!isAdmin(req)) return gagal(res, 'Tidak diizinkan', 403);
  try {
    var [data] = await sql_enak.raw(`SELECT provider_id, provider FROM provider WHERE deletedAt IS NULL ORDER BY provider ASC`);
    res.json({ status: 200, message: 'sukses', data: data });
  } catch (err) { gagal(res, err); }
});

// Baris "Jalan Lain" ditandai luar_ruas = 1; di form dipakai sebagai pilihan "Di luar ruas"
router.get(JU + '/api/master_ruas', cek_pemohon, async function (req, res) {
  try {
    var [data] = await sql_enak.raw(
      `SELECT id, ${helper.KOLOM_SALINAN_RUAS.join(', ')}, t_k30cm, jr_atk15cm, (nm_ruas = ?) AS luar_ruas
         FROM master_retribusi ORDER BY nm_ruas ASC`,
      [helper.NAMA_RUAS_LAIN]
    );
    res.json({ status: 200, message: 'sukses', data: data });
  } catch (err) { gagal(res, err); }
});

// ---------------- API: permohonan ----------------
router.post(JU + '/api/list', cek_vendor, async function (req, res) {
  try {
    // ada_file_pp: persetujuan prinsip / rekomendasi TTD sudah diupload admin (pembukaan jalan: diunduh dari dashboard)
    var [data] = await sql_enak.raw(
      `SELECT x.*, (pp.file_ttd IS NOT NULL) AS ada_file_pp
         FROM (${helper.SQL_REKAP} AND p.id_user = ? AND p.jenis_izin = ?) x
         LEFT JOIN permohonan_persetujuan_prinsip pp ON pp.permohonan_id = x.permohonan_id
        ORDER BY x.permohonan_id DESC`,
      [getUser(req).id_user, JENIS.kode]);
    data.forEach(function (d) { d.bisa_ubah = helper.bisaUbah(d); });
    res.json({ status: 200, message: 'sukses', data: data });
  } catch (err) { gagal(res, err); }
});

router.get(JU + '/api/detail/:id_permohonan', cek_pemohon, async function (req, res) {
  try {
    var p = await ambilMilik(req, res, false);
    if (!p) return;
    res.json({ status: 200, message: 'sukses', data: await helper.getDetail(p) });
  } catch (err) { gagal(res, err); }
});

// Simpan provider + baris ruas.
// body: { provider_id, ruas: [{ permohonan_ruas_id?, ruas_id ('' = luar ruas),
//                              <kolom jumlah tiap komponen: jml_t_k30cm, jml_t_l30cm, ..., panjang_kabel, jml_jr_atl15cm> }] }
router.post(JU + '/api/simpan/:id_permohonan', cek_pemohon, async function (req, res) {
  try {
    var p = await ambilMilik(req, res, true);
    if (!p) return;
    var body = req.body || {};
    var ruas = Array.isArray(body.ruas) ? body.ruas : [];
    var idRuasLain = await helper.getIdRuasLain();

    // Hanya admin yang memilih provider; pemohon lewat api/verifikasi_provider
    var provider_id = body.provider_id ? Number(body.provider_id) : null;
    if (JENIS.pakai_provider && isAdmin(req) && provider_id !== (p.provider_id || null)) {
      await sql_enak.raw(
        `UPDATE permohonan SET provider_id = ?, status_provider = ?, keterangan_provider = NULL,
                provider_diverifikasiAt = NOW(), provider_diverifikasi_oleh = ?, lastUpdateAt = NOW()
          WHERE permohonan_id = ?`,
        [provider_id, provider_id ? 'terverifikasi' : 'belum', getUser(req).id_user, p.permohonan_id]);
    }

    for (var i = 0; i < ruas.length; i++) {
      var r = ruas[i];
      // ruas kosong = di luar ruas -> pakai tarif baris Jalan Lain
      var ruas_id = r.ruas_id ? Number(r.ruas_id) : idRuasLain;
      var tarif = { t_k30cm: 0, jr_atk15cm: 0 };
      if (ruas_id) {
        var [mr] = await sql_enak.raw(`SELECT t_k30cm, jr_atk15cm FROM master_retribusi WHERE id = ?`, [ruas_id]);
        if (!mr.length) return gagal(res, 'Ruas jalan baris ke-' + (i + 1) + ' tidak ditemukan', 400);
        tarif = mr[0];
      }
      // Unit = bilangan bulat, meter = desimal; tarif lain (t_l30cm, jr_*) disalin dari master lewat salinDataRuas
      var kolom = ['ruas_id', 'tarif_tiang', 'tarif_kabel'];
      var nilai = [ruas_id, tarif.t_k30cm || 0, tarif.jr_atk15cm || 0];
      KOMPONEN.forEach(function (k) {
        kolom.push(k.jumlah);
        // Unit & panjang kabel bilangan bulat; panjang kabel dibulatkan ke meter terdekat
        var n = k.satuan === 'Unit' ? parseInt(r[k.jumlah]) : parseFloat(r[k.jumlah]);
        if (k.jumlah === 'panjang_kabel') n = Math.round(n);
        nilai.push(Math.max(0, n || 0));
      });
      var id_ruas_tersimpan = null;
      if (r.permohonan_ruas_id) {
        var [ubah] = await sql_enak.raw(
          `UPDATE permohonan_ruas SET ${kolom.map(function (k) { return k + ' = ?'; }).join(', ')}, lastUpdateAt = NOW()
            WHERE permohonan_ruas_id = ? AND permohonan_id = ? AND deletedAt IS NULL`,
          nilai.concat([r.permohonan_ruas_id, p.permohonan_id])
        );
        if (ubah.affectedRows) id_ruas_tersimpan = r.permohonan_ruas_id;
      } else {
        var [baru] = await sql_enak.raw(
          `INSERT INTO permohonan_ruas (${kolom.join(', ')}, permohonan_id, insertedAt, lastUpdateAt)
           VALUES (${kolom.map(function () { return '?'; }).join(', ')}, ?, NOW(), NOW())`,
          nilai.concat([p.permohonan_id])
        );
        id_ruas_tersimpan = baru.insertId;
      }
      if (id_ruas_tersimpan) {
        await helper.salinDataRuas(id_ruas_tersimpan);
        await helper.sinkronKomponenDigitasi(id_ruas_tersimpan);
      }
    }
    res.json({ status: 200, message: 'sukses', data: await helper.getRuas(p.permohonan_id) });
  } catch (err) { gagal(res, err); }
});

// Verifikasi awal (provider + dokumen) hanya untuk jenis yang memakainya; reklame langsung isi & ajukan
if (JENIS.verifikasi_awal) {
// Pemohon mengirim nama provider (teks bebas) + dokumen persyaratan untuk diverifikasi admin di backoffice
// body: { provider_usulan }
router.post(JU + '/api/verifikasi_provider/:id_permohonan', cek_pemohon, async function (req, res) {
  try {
    var p = await ambilMilik(req, res, false);
    if (!p) return;
    if (!helper.bisaIsiAwal(p)) return gagal(res, 'Provider & persyaratan sedang / sudah diverifikasi', 400);
    var usulan = String((req.body || {}).provider_usulan || '').trim().slice(0, 255);
    var kurang = [];
    if (JENIS.pakai_provider && !usulan) kurang.push('Nama provider belum diisi');
    if (!p.nama_pemohon) kurang.push('Nama pemohon belum diisi');
    var ada = (await helper.getDokumen(p.permohonan_id, p.jenis_izin)).map(function (d) { return d.jenis_dokumen; });
    helper.dokumenWajib(JENIS.kode).forEach(function (j) {
      if (ada.indexOf(j) === -1) kurang.push('Dokumen belum diupload: ' + JENIS_DOKUMEN[j]);
    });
    if (kurang.length) return res.status(400).json({ status: 400, message: kurang.join('\n'), data: kurang });
    await sql_enak.raw(
      `UPDATE permohonan SET provider_usulan = ?, status_provider = 'menunggu', keterangan_provider = NULL,
              provider_diusulkanAt = NOW(), lastUpdateAt = NOW()
        WHERE permohonan_id = ?`,
      [usulan || null, p.permohonan_id]
    );
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});
}

// Data pemohon + upload dokumen persyaratan (modal "Upload")
router.post(JU + '/api/syarat/:id_permohonan', cek_pemohon, function (req, res) {
  helper.upload_dokumen(req, res, async function (errUpload) {
    if (errUpload) return gagal(res, errUpload, 400);
    try {
      var p = await ambilMilik(req, res, false);
      if (!p) return;
      // Persyaratan ikut diverifikasi bersama provider: terkunci selama menunggu / setelah terverifikasi
      if (!(isAdmin(req) ? helper.bisaUbah(p, true) : helper.bisaIsiAwal(p))) {
        return gagal(res, 'Persyaratan sedang / sudah diverifikasi dan tidak bisa diubah', 400);
      }
      var b = req.body || {};
      await sql_enak.raw(
        `UPDATE permohonan SET nama_pemohon = ?, jabatan_pemohon = ?, telp_pemohon = ?, email_pemohon = ?, lastUpdateAt = NOW()
          WHERE permohonan_id = ?`,
        [b.nama_pemohon || null, b.jabatan_pemohon || null, b.telp_pemohon || null, b.email_pemohon || null, p.permohonan_id]
      );
      var files = req.files || {};
      for (var jenis in files) {
        var f = files[jenis][0];
        // Dokumen milik jenis izin lain tidak disimpan
        if (!JENIS_DOKUMEN[jenis]) { fs.unlink(f.path, function () {}); continue; }
        await sql_enak.raw(
          `INSERT INTO permohonan_dokumen (permohonan_id, jenis_dokumen, nama_file, nama_asli, insertedAt, lastUpdateAt)
           VALUES (?, ?, ?, ?, NOW(), NOW())
           ON DUPLICATE KEY UPDATE nama_file = VALUES(nama_file), nama_asli = VALUES(nama_asli), lastUpdateAt = NOW()`,
          [p.permohonan_id, jenis, f.filename, f.originalname]
        );
      }
      res.json({ status: 200, message: 'sukses', data: await helper.getDokumen(p.permohonan_id, p.jenis_izin) });
    } catch (err) { gagal(res, err); }
  });
});

router.get(JU + '/dokumen/:id_permohonan/:id_dokumen', cek_pemohon, async function (req, res) {
  try {
    var p = await ambilMilik(req, res, false);
    if (!p) return;
    var [rows] = await sql_enak.raw(
      `SELECT * FROM permohonan_dokumen WHERE permohonan_dokumen_id = ? AND permohonan_id = ?`,
      [req.params.id_dokumen, p.permohonan_id]
    );
    helper.kirimDokumen(res, rows[0]);
  } catch (err) { gagal(res, err); }
});

// Ajukan ke admin: wajib provider, pemohon, minimal 1 ruas, dan dokumen wajib lengkap
router.post(JU + '/api/ajukan/:id_permohonan', cek_pemohon, async function (req, res) {
  try {
    var p = await ambilMilik(req, res, false);
    if (!p) return;
    if (!helper.bisaUbah(p)) return gagal(res, 'Hanya permohonan draft / revisi yang bisa diajukan', 400);
    var kurang = [];
    if (!helper.providerTerverifikasi(p)) kurang.push(JENIS.pakai_provider ? 'Provider belum diverifikasi admin' : 'Dokumen persyaratan belum diverifikasi admin');
    if (!p.nama_pemohon) kurang.push('Nama pemohon belum diisi');
    var ruas = await helper.getRuas(p.permohonan_id);
    if (!ruas.length) kurang.push('Belum ada ruas jalan');
    var ada = (await helper.getDokumen(p.permohonan_id, p.jenis_izin)).map(function (d) { return d.jenis_dokumen; });
    helper.dokumenWajib(JENIS.kode).forEach(function (j) {
      if (ada.indexOf(j) === -1) kurang.push('Dokumen belum diupload: ' + JENIS_DOKUMEN[j]);
    });
    if (kurang.length) return res.status(400).json({ status: 400, message: kurang.join('\n'), data: kurang });

    await sql_enak.raw(
      `UPDATE permohonan SET status = 'diajukan', tahap = 'verifikasi', diajukanAt = NOW(), lastUpdateAt = NOW() WHERE permohonan_id = ?`,
      [p.permohonan_id]
    );
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

// Hapus permohonan hanya untuk draft / revisi, juga bagi admin
router.get(JU + '/api/hapus/:id_permohonan', cek_pemohon, async function (req, res) {
  try {
    var p = await ambilMilik(req, res, false);
    if (!p) return;
    if (!helper.bisaUbah(p)) return gagal(res, 'Permohonan sudah diajukan / diproses dan tidak bisa dihapus', 400);
    await sql_enak.raw(`UPDATE permohonan SET deletedAt = NOW() WHERE permohonan_id = ?`, [p.permohonan_id]);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

// Hapus satu baris ruas beserta digitasinya (tiang, kabel, titik)
router.get(JU + '/api/ruas/hapus/:id_permohonan/:id_ruas', cek_pemohon, async function (req, res) {
  try {
    var x = await ambilRuasMilik(req, res, true);
    if (!x) return;
    var id = x.ruas.permohonan_ruas_id;
    await sql_enak.raw(`UPDATE permohonan_ruas SET deletedAt = NOW() WHERE permohonan_ruas_id = ?`, [id]);
    await sql_enak.raw(`UPDATE permohonan_tiang SET deletedAt = NOW() WHERE permohonan_ruas_id = ? AND deletedAt IS NULL`, [id]);
    await sql_enak.raw(`UPDATE permohonan_kabel SET deletedAt = NOW() WHERE permohonan_ruas_id = ? AND deletedAt IS NULL`, [id]);
    await sql_enak.raw(`UPDATE permohonan_titik SET deletedAt = NOW() WHERE permohonan_ruas_id = ? AND deletedAt IS NULL`, [id]);
    await sql_enak.raw(`UPDATE permohonan_akses SET deletedAt = NOW() WHERE permohonan_ruas_id = ? AND deletedAt IS NULL`, [id]);
    res.json({ status: 200, message: 'sukses', data: null });
  } catch (err) { gagal(res, err); }
});

// ---------------- API: digitasi tiang / kabel ----------------
var DIGITASI = {
  tiang: { table: 'permohonan_tiang', pk: 'permohonan_tiang_id', geom: /^POINT\s*\(/i },
  kabel: { table: 'permohonan_kabel', pk: 'permohonan_kabel_id', geom: /^LINESTRING\s*\(/i },
  titik: { table: 'permohonan_titik', pk: 'permohonan_titik_id', geom: /^POINT\s*\(/i }
};
DIGITASI.akses = { table: 'permohonan_akses', pk: 'permohonan_akses_id', geom: DIGITASI.titik.geom };
function cfgDigitasi(jenis) {
  return JENIS.digitasi.indexOf(jenis) === -1 ? null : DIGITASI[jenis];
}

router.get(JU + '/api/digitasi/:jenis/:id_permohonan/:id_ruas', cek_pemohon, async function (req, res) {
  try {
    if (!cfgDigitasi(req.params.jenis)) return gagal(res, 'Jenis tidak dikenal', 400);
    var x = await ambilRuasMilik(req, res, false);
    if (!x) return;
    var data = await helper.getDigitasi(x.permohonan.permohonan_id, x.ruas.permohonan_ruas_id);
    res.json({ status: 200, message: 'sukses', data: { ruas: x.ruas, fitur: data[req.params.jenis] } });
  } catch (err) { gagal(res, err); }
});

// body: { fitur: [{ id?, wkt, jumlah, panjang?, keterangan }], hapus: [id, ...] }
router.post(JU + '/api/digitasi/:jenis/:id_permohonan/:id_ruas', cek_pemohon, async function (req, res) {
  try {
    var cfg = cfgDigitasi(req.params.jenis);
    if (!cfg) return gagal(res, 'Jenis tidak dikenal', 400);
    var x = await ambilRuasMilik(req, res, true);
    if (!x) return;
    var id_p = x.permohonan.permohonan_id, id_r = x.ruas.permohonan_ruas_id;
    var fitur = Array.isArray(req.body.fitur) ? req.body.fitur : [];
    var hapus = Array.isArray(req.body.hapus) ? req.body.hapus : [];

    for (var i = 0; i < fitur.length; i++) {
      if (!cfg.geom.test(String(fitur[i].wkt || ''))) return gagal(res, 'Geometri ' + req.params.jenis + ' ke-' + (i + 1) + ' tidak valid', 400);
    }
    if (hapus.length) {
      await sql_enak.raw(
        `UPDATE ${cfg.table} SET deletedAt = NOW() WHERE ${cfg.pk} IN (${hapus.map(function () { return '?'; }).join(',')})
            AND permohonan_ruas_id = ? AND deletedAt IS NULL`,
        hapus.concat([id_r])
      );
    }
    for (var j = 0; j < fitur.length; j++) {
      var f = fitur[j];
      var kolom = { jumlah: Math.max(1, parseInt(f.jumlah) || 1), keterangan: f.keterangan || null };
      // Panjang kabel disimpan dalam meter bulat (tanpa desimal)
      if (req.params.jenis === 'kabel') kolom.panjang = Math.max(0, Math.round(parseFloat(f.panjang) || 0));
      // Titik akses: luas (M2) untuk retribusi per M2
      if (req.params.jenis === 'akses') kolom.luas = Math.max(0, Math.round((parseFloat(f.luas) || 0) * 100) / 100);
      // Kategori tiang (t_*) / kabel (jr_*); di luar daftar -> kategori bawaan
      var kategori = helper.kategoriValid(req.params.jenis, f.kategori);
      if (kategori) kolom.kategori = kategori;
      var set = Object.keys(kolom);
      var nilai = set.map(function (k) { return kolom[k]; });
      if (f.id) {
        await sql_enak.raw(
          `UPDATE ${cfg.table} SET SHAPE = ST_GeomFromText(?), ${set.map(function (k) { return k + ' = ?'; }).join(', ')}, lastUpdateAt = NOW()
            WHERE ${cfg.pk} = ? AND permohonan_ruas_id = ? AND deletedAt IS NULL`,
          [f.wkt].concat(nilai, [f.id, id_r])
        );
      } else {
        await sql_enak.raw(
          `INSERT INTO ${cfg.table} (permohonan_id, permohonan_ruas_id, SHAPE, ${set.join(', ')}, insertedAt, lastUpdateAt)
           VALUES (?, ?, ST_GeomFromText(?), ${set.map(function () { return '?'; }).join(', ')}, NOW(), NOW())`,
          [id_p, id_r, f.wkt].concat(nilai)
        );
      }
    }
    await helper.sinkronTotalRuas(id_r);
    var data = await helper.getDigitasi(id_p, id_r);
    res.json({ status: 200, message: 'sukses', data: { fitur: data[req.params.jenis] } });
  } catch (err) { gagal(res, err); }
});
}

rutePermohonan('jaringan_utilitas');
rutePermohonan('reklame');
rutePermohonan('pembukaan_jalan');


module.exports = router;
