-- Persyaratan dokumen izin pembukaan jalan / akses (permohonan.jenis_izin = 'pembukaan_jalan').
-- Persyaratan administrasi dihapus; persyaratan teknis diganti menjadi (kunci di helpper/permohonan.js JENIS_DOKUMEN_AKSES):
--   gambar_situasi      = Gambar situasi bangunan
--   peruntukan_bangunan = Jenis peruntukan bangunan
--   rencana_akses       = Rencana jalan akses
--   rencana_drainase    = Rencana sistem drainase
-- permohonan_dokumen.jenis_dokumen berupa varchar(50), jadi kunci baru tidak butuh perubahan struktur tabel.
-- Jalankan sekali di database 2026_jut_tegal (MySQL 8.4).

ALTER TABLE `permohonan_dokumen`
  MODIFY COLUMN `jenis_dokumen` varchar(50) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL
    COMMENT 'kunci dokumen (helpper/permohonan.js). Pembukaan jalan: gambar_situasi, peruntukan_bangunan, rencana_akses, rencana_drainase';

-- Cek: dokumen pembukaan jalan dengan jenis lama (tidak tampil lagi di form & backoffice)
SELECT d.permohonan_id, p.status, p.tahap, d.jenis_dokumen, d.nama_asli
  FROM permohonan_dokumen d
  JOIN permohonan p ON p.permohonan_id = d.permohonan_id
 WHERE p.jenis_izin = 'pembukaan_jalan'
   AND d.jenis_dokumen NOT IN ('gambar_situasi', 'peruntukan_bangunan', 'rencana_akses', 'rencana_drainase');

-- Opsional: hapus baris dokumen lama di atas (file fisiknya di uploads/permohonan tetap ada).
-- Jangan dijalankan jika dokumen lama permohonan yang sudah diajukan masih diperlukan sebagai arsip.
-- DELETE d FROM permohonan_dokumen d
--   JOIN permohonan p ON p.permohonan_id = d.permohonan_id
--  WHERE p.jenis_izin = 'pembukaan_jalan'
--    AND d.jenis_dokumen NOT IN ('gambar_situasi', 'peruntukan_bangunan', 'rencana_akses', 'rencana_drainase');
