-- Pengingat masa berlaku izin terbit & jaminan ke pemohon (helpper/pengingat_izin.js, menu Data Perizinan).
-- jenis = 'izin' (masa berlaku izin, mulai 2 bulan sebelum habis) atau kode jaminan persetujuan prinsip
-- ('jaminan_pelaksanaan', 'jaminan_pemeliharaan', 'asuransi_pihak_ketiga'; mulai 1 minggu sebelum habis).
-- Semua berhenti 1 minggu setelah habis. Satu baris per tanggal akhir: bila tanggal akhir berubah (diperpanjang),
-- hitungan pengingat mulai dari awal.
-- Jalankan sekali di database 2026_jut_tegal (MySQL 8.4).

CREATE TABLE IF NOT EXISTS `permohonan_pengingat_masa_berlaku` (
  `permohonan_pengingat_masa_berlaku_id` int NOT NULL AUTO_INCREMENT,
  `permohonan_id` int NOT NULL,
  `jenis` varchar(40) COLLATE utf8mb4_unicode_ci NOT NULL,
  `tgl_akhir` date NOT NULL COMMENT 'tanggal akhir masa berlaku yang diingatkan',
  `pengingat_terakhir` date NOT NULL COMMENT 'tanggal email pengingat terakhir dikirim',
  `pengingat_jumlah` int NOT NULL DEFAULT 0 COMMENT 'jumlah email pengingat yang sudah dikirim',
  PRIMARY KEY (`permohonan_pengingat_masa_berlaku_id`),
  UNIQUE KEY `uk_pengingat_masa_berlaku` (`permohonan_id`, `jenis`, `tgl_akhir`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
