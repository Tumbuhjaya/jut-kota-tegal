// Pengingat masa berlaku izin terbit (menu Data Perizinan: disetujui + SK TTD) ke pemohon, jaringan utilitas & reklame.
// - Izin Pemanfaatan Bagian Jalan: mulai 2 bulan sebelum tanggal berlaku berakhir (poin 4 SK)
// - Jaminan Pelaksanaan, Jaminan Pemeliharaan, Polis Asuransi: mulai 1 minggu sebelum tanggal akhir
// Semua berhenti 1 minggu setelah tanggal akhir. Email dikirim maksimal sekali per INTERVAL_HARI per item.
// Catatan pengiriman: tabel permohonan_pengingat_masa_berlaku (database/pengingat_masa_berlaku_izin.sql).
// Matikan dengan env PENGINGAT_IZIN=0 (mis. saat menjalankan aplikasi lokal yang terhubung ke database server).
var CronJob = require('cron').CronJob;
var sql_enak = require('../database/mysql_enak.js').connection;
var helper = require('./permohonan.js');
var tahapan = require('./tahapan_perizinan.js');

var JENIS_IZIN = ['jaringan_utilitas', 'reklame'];
var BULAN_SEBELUM_IZIN = 2;
var HARI_SEBELUM_JAMINAN = 7;
var HARI_SESUDAH = 7;
var INTERVAL_HARI = 7;

var LABEL_JAMINAN = {
  jaminan_pelaksanaan: 'Jaminan Pelaksanaan',
  jaminan_pemeliharaan: 'Jaminan Pemeliharaan',
  asuransi_pihak_ketiga: 'Polis Asuransi (Asuransi Kerugian Pihak Ketiga)'
};

function hariIni() {
  var d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
}

function tanggalLokal(v) {
  var d = new Date(v);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

function tambahHari(d, n) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}

// YYYY-MM-DD menurut tanggal lokal (kolom DATE)
function ymd(d) {
  function dua(n) { return (n < 10 ? '0' : '') + n; }
  return d.getFullYear() + '-' + dua(d.getMonth() + 1) + '-' + dua(d.getDate());
}

var BULAN = ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];
function tanggalIndo(d) {
  return d.getDate() + ' ' + BULAN[d.getMonth()] + ' ' + d.getFullYear();
}

// Rentang pengingat satu item; jenis = 'izin' atau kode jaminan
function masaPengingat(jenis, akhir) {
  akhir = tanggalLokal(akhir);
  var mulai = jenis === 'izin'
    ? new Date(akhir.getFullYear(), akhir.getMonth() - BULAN_SEBELUM_IZIN, akhir.getDate())
    : tambahHari(akhir, -HARI_SEBELUM_JAMINAN);
  return { mulai: mulai, akhir: akhir, selesai: tambahHari(akhir, HARI_SESUDAH) };
}

function dalamMasaPengingat(jenis, akhir, hari) {
  if (!akhir) return false;
  var m = masaPengingat(jenis, akhir);
  hari = hari || hariIni();
  return hari >= m.mulai && hari <= m.selesai;
}

// Item pengingat dari data izin terbit (tahapan.listTerbit)
function itemPengingat(d) {
  var item = [];
  if (d.berlaku_sampai) item.push({ jenis: 'izin', akhir: d.berlaku_sampai });
  Object.keys(LABEL_JAMINAN).forEach(function (kode) {
    var j = d.jaminan && d.jaminan[kode];
    if (j && j.akhir) item.push({ jenis: kode, akhir: j.akhir });
  });
  return item;
}

// Tandai dulu sebelum kirim agar tidak terkirim dua kali bila ada lebih dari satu server yang menjalankan job ini
async function klaim(permohonan_id, jenis, tgl_akhir) {
  var [baru] = await sql_enak.raw(
    `INSERT IGNORE INTO permohonan_pengingat_masa_berlaku (permohonan_id, jenis, tgl_akhir, pengingat_terakhir, pengingat_jumlah)
     VALUES (?, ?, ?, CURDATE(), 1)`,
    [permohonan_id, jenis, tgl_akhir]
  );
  if (baru.affectedRows) return true;
  var [ulang] = await sql_enak.raw(
    `UPDATE permohonan_pengingat_masa_berlaku
        SET pengingat_terakhir = CURDATE(), pengingat_jumlah = pengingat_jumlah + 1
      WHERE permohonan_id = ? AND jenis = ? AND tgl_akhir = ?
        AND pengingat_terakhir <= DATE_SUB(CURDATE(), INTERVAL ? DAY)`,
    [permohonan_id, jenis, tgl_akhir, INTERVAL_HARI]
  );
  return !!ulang.affectedRows;
}

function isiEmail(p, item, hari) {
  var akhir = tanggalLokal(item.akhir);
  var sisa = Math.round((akhir - hari) / 86400000);
  var keadaan = sisa > 0 ? 'akan berakhir dalam <b>' + sisa + ' hari</b>'
    : sisa === 0 ? '<b>berakhir hari ini</b>'
    : '<b>telah berakhir ' + (-sisa) + ' hari yang lalu</b>';
  if (item.jenis === 'izin') {
    return {
      judul: 'Pengingat Masa Berlaku Izin',
      isi: '<p>Izin Pemanfaatan Bagian Jalan untuk ' + helper.jenisIzin(p).objek +
        (p.no_sk ? ' dengan Nomor <b>' + tahapan.escHtml(p.no_sk) + '</b>' : '') +
        ' berlaku sampai dengan <b>' + tanggalIndo(akhir) + '</b> dan ' + keadaan + '.</p>' +
        '<p>Apabila masih membutuhkan lahan, silakan mengajukan perpanjangan Izin Pemanfaatan Ruang Milik Jalan Kota ' +
        'paling lambat 45 (empat puluh lima) hari kalender sebelum masa izin berakhir.</p>'
    };
  }
  var label = LABEL_JAMINAN[item.jenis];
  return {
    judul: 'Pengingat Masa Berlaku ' + label,
    isi: '<p>' + label + ' pada izin pemanfaatan bagian jalan Anda' +
      (p.no_sk ? ' (Nomor Izin <b>' + tahapan.escHtml(p.no_sk) + '</b>)' : '') +
      ' berlaku sampai dengan <b>' + tanggalIndo(akhir) + '</b> dan ' + keadaan + '.</p>' +
      '<p>Mohon segera memperpanjang dan menyerahkan ' + label + ' yang baru.</p>'
  };
}

async function kirimPengingat() {
  var hari = hariIni();
  var jumlah = 0;
  for (var i = 0; i < JENIS_IZIN.length; i++) {
    var data = await tahapan.listTerbit(JENIS_IZIN[i]);
    for (var k = 0; k < data.length; k++) {
      var item = itemPengingat(data[k]).filter(function (it) { return dalamMasaPengingat(it.jenis, it.akhir, hari); });
      if (!item.length) continue;
      var p = await helper.getPermohonan(data[k].permohonan_id);
      if (!p) continue;
      for (var n = 0; n < item.length; n++) {
        if (!await klaim(p.permohonan_id, item[n].jenis, ymd(tanggalLokal(item[n].akhir)))) continue;
        var e = isiEmail(p, item[n], hari);
        await tahapan.kirimNotifikasi(p, e.judul, e.isi);
        jumlah++;
      }
    }
  }
  if (jumlah) console.log('[pengingat_izin] email terkirim: ' + jumlah);
}

// Catatan pengingat untuk tabel Data Perizinan: d.pengingat (izin) & d.jaminan[kode].pengingat
// = { jumlah, terakhir, dalam_masa } ; hanya catatan untuk tanggal akhir yang berlaku sekarang
async function lampirkanPengingat(data) {
  var catatan = {};
  if (data.length) {
    try {
      var [rows] = await sql_enak.raw(
        `SELECT permohonan_id, jenis, DATE_FORMAT(tgl_akhir, '%Y-%m-%d') AS tgl_akhir,
                pengingat_terakhir, pengingat_jumlah
           FROM permohonan_pengingat_masa_berlaku
          WHERE permohonan_id IN (?)`,
        [data.map(function (d) { return d.permohonan_id; })]
      );
      rows.forEach(function (r) { catatan[r.permohonan_id + '|' + r.jenis + '|' + r.tgl_akhir] = r; });
    } catch (err) {
      console.log('[pengingat_izin]', err.message);
    }
  }
  var hari = hariIni();
  function info(id, jenis, akhir) {
    if (!akhir) return null;
    var r = catatan[id + '|' + jenis + '|' + ymd(tanggalLokal(akhir))];
    return {
      jumlah: r ? Number(r.pengingat_jumlah) : 0,
      terakhir: r ? r.pengingat_terakhir : null,
      dalam_masa: dalamMasaPengingat(jenis, akhir, hari)
    };
  }
  data.forEach(function (d) {
    d.pengingat = info(d.permohonan_id, 'izin', d.berlaku_sampai);
    Object.keys(d.jaminan || {}).forEach(function (kode) {
      d.jaminan[kode].pengingat = info(d.permohonan_id, kode, d.jaminan[kode].akhir);
    });
  });
  return data;
}

function jalankan() {
  kirimPengingat().catch(function (err) { console.log('[pengingat_izin]', err); });
}

function mulai() {
  if (process.env.PENGINGAT_IZIN === '0') return console.log('[pengingat_izin] dimatikan (PENGINGAT_IZIN=0)');
  // Setiap hari pukul 08:00 WIB
  new CronJob('0 0 8 * * *', jalankan, null, true, 'Asia/Jakarta');
  // Susulan saat server baru menyala (mis. restart setelah jam 08:00); yang belum lewat INTERVAL_HARI akan dilewati
  setTimeout(jalankan, 60 * 1000);
}

module.exports = {
  kirimPengingat: kirimPengingat,
  lampirkanPengingat: lampirkanPengingat,
  masaPengingat: masaPengingat,
  mulai: mulai
};
