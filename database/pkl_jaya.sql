-- =============================================================================
-- DATABASE PROYEK PRAKERIN : PKL JAYA
-- Sistem Manajemen Absensi Geofence GPS & Laporan Kegiatan Harian Magang
-- Instansi : PT Angkasa Pura Indonesia (Persero) KC Bandara Supadio Pontianak
-- Sekolah  : SMK Al Madani Pontianak — Kelas XII RPL (2026/2027)
-- DBMS     : MySQL 8.0+ / MariaDB 10.6+
-- =============================================================================

CREATE DATABASE IF NOT EXISTS `pkl_jaya`
  DEFAULT CHARACTER SET utf8mb4
  COLLATE utf8mb4_unicode_ci;

USE `pkl_jaya`;

SET FOREIGN_KEY_CHECKS = 0;

-- -----------------------------------------------------------------------------
-- 1. Tabel `users` — Data akun pengguna (Peserta Magang & Admin/Pembimbing)
--    Mendukung penyatuan otomatis Google OAuth <-> Email/Password (`google+local`)
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `users`;
CREATE TABLE `users` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `sub` VARCHAR(64) NOT NULL COMMENT 'ID unik pengguna (Google Sub atau ID lokal)',
  `name` VARCHAR(80) NOT NULL,
  `email` VARCHAR(120) DEFAULT NULL,
  `username` VARCHAR(64) DEFAULT NULL,
  `role` ENUM('user', 'admin') NOT NULL DEFAULT 'user',
  `provider` ENUM('google', 'local', 'google+local', 'admin_precreated') NOT NULL DEFAULT 'local',
  `password_hash` VARCHAR(255) DEFAULT NULL COMMENT 'Hash scrypt + salt untuk akun lokal / hybrid',
  `picture_url` VARCHAR(500) DEFAULT NULL,
  `merged_into` VARCHAR(64) DEFAULT NULL COMMENT 'Alias sub kanonik jika akun lokal disatukan ke Google OAuth',
  `last_login_at` DATETIME DEFAULT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_sub` (`sub`),
  UNIQUE KEY `uq_users_email` (`email`),
  UNIQUE KEY `uq_users_username` (`username`),
  KEY `idx_users_role` (`role`),
  KEY `idx_users_merged_into` (`merged_into`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 2. Tabel `profiles` — Biodata peserta magang untuk header laporan & Excel
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `profiles`;
CREATE TABLE `profiles` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `nama_lengkap` VARCHAR(120) NOT NULL,
  `asal_instansi` VARCHAR(150) NOT NULL COMMENT 'Asal Sekolah / Universitas',
  `jurusan` VARCHAR(120) NOT NULL,
  `unit_penempatan` VARCHAR(120) NOT NULL,
  `periode_magang` VARCHAR(100) NOT NULL,
  `tanggal_masuk` DATE DEFAULT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_profiles_user_id` (`user_id`),
  CONSTRAINT `fk_profiles_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 3. Tabel `attendance_entries` — Data absensi harian & deteksi Geofence GPS
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `attendance_entries`;
CREATE TABLE `attendance_entries` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `entry_uid` VARCHAR(64) NOT NULL COMMENT 'ID sinkronisasi lintas perangkat (Web/APK)',
  `user_id` BIGINT UNSIGNED NOT NULL,
  `tanggal` DATE NOT NULL,
  `status` ENUM('masuk', 'sekolah', 'izin', 'sakit', 'alpha', 'libur', 'custom') NOT NULL DEFAULT 'masuk',
  `custom_status` VARCHAR(120) DEFAULT NULL,
  `jam_statik_masuk` VARCHAR(10) DEFAULT NULL COMMENT 'Otomatis 07:30',
  `jam_realtime_masuk` VARCHAR(10) DEFAULT NULL COMMENT 'Tercatat otomatis oleh GPS Geofence',
  `jam_keluar` VARCHAR(10) DEFAULT NULL COMMENT 'Senin-Kamis 16:30, Jumat 15:30',
  `kegiatan` TEXT DEFAULT NULL,
  `keterangan` VARCHAR(300) DEFAULT NULL,
  `sumber_input` ENUM('geofence', 'manual_user', 'admin') NOT NULL DEFAULT 'geofence',
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_attendance_uid` (`entry_uid`),
  UNIQUE KEY `uq_attendance_user_date` (`user_id`, `tanggal`),
  KEY `idx_attendance_date` (`tanggal`),
  KEY `idx_attendance_status` (`status`),
  CONSTRAINT `fk_attendance_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 4. Tabel `daily_reports` — Logbook kegiatan harian beserta dokumentasi foto
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `daily_reports`;
CREATE TABLE `daily_reports` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `report_uid` VARCHAR(64) NOT NULL,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `judul` VARCHAR(180) NOT NULL,
  `unit_pengirim` VARCHAR(120) DEFAULT NULL,
  `tanggal_laporan` DATE NOT NULL,
  `prioritas` ENUM('Tinggi', 'Sedang', 'Rendah') NOT NULL DEFAULT 'Sedang',
  `deskripsi` TEXT DEFAULT NULL,
  `foto_path` VARCHAR(255) DEFAULT NULL COMMENT 'Path gambar dokumentasi terverifikasi',
  `is_deleted` TINYINT(1) NOT NULL DEFAULT 0,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_reports_uid` (`report_uid`),
  KEY `idx_reports_user_date` (`user_id`, `tanggal_laporan`),
  CONSTRAINT `fk_reports_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 5. Tabel `geofence_settings` — Titik koordinat & radius area kantor magang
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `geofence_settings`;
CREATE TABLE `geofence_settings` (
  `id` INT UNSIGNED NOT NULL AUTO_INCREMENT,
  `nama_lokasi` VARCHAR(150) NOT NULL,
  `latitude` DECIMAL(10, 6) NOT NULL,
  `longitude` DECIMAL(10, 6) NOT NULL,
  `radius_meter` INT UNSIGNED NOT NULL DEFAULT 50,
  `updated_by` BIGINT UNSIGNED DEFAULT NULL,
  `updated_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  CONSTRAINT `fk_geofence_admin`
    FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`)
    ON DELETE SET NULL ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 6. Tabel `custom_statuses` — Preset status kehadiran custom per peserta
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `custom_statuses`;
CREATE TABLE `custom_statuses` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `label` VARCHAR(100) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_custom_status_user` (`user_id`),
  CONSTRAINT `fk_custom_statuses_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- 7. Tabel `quick_templates` — Template cepat pengisian laporan kegiatan harian
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS `quick_templates`;
CREATE TABLE `quick_templates` (
  `id` BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `user_id` BIGINT UNSIGNED NOT NULL,
  `isi_template` VARCHAR(300) NOT NULL,
  `created_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (`id`),
  KEY `idx_quick_template_user` (`user_id`),
  CONSTRAINT `fk_quick_templates_user`
    FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
    ON DELETE CASCADE ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- -----------------------------------------------------------------------------
-- View `v_rekap_absensi_bulanan` — Ringkasan kehadiran per peserta per bulan
-- -----------------------------------------------------------------------------
DROP VIEW IF EXISTS `v_rekap_absensi_bulanan`;
CREATE VIEW `v_rekap_absensi_bulanan` AS
SELECT
  u.id AS user_id,
  COALESCE(p.nama_lengkap, u.name) AS nama_peserta,
  p.asal_instansi,
  p.unit_penempatan,
  DATE_FORMAT(a.tanggal, '%Y-%m') AS bulan,
  COUNT(*) AS total_tercatat,
  SUM(CASE WHEN a.status = 'masuk' THEN 1 ELSE 0 END) AS total_hadir,
  SUM(CASE WHEN a.status = 'sakit' THEN 1 ELSE 0 END) AS total_sakit,
  SUM(CASE WHEN a.status = 'izin' THEN 1 ELSE 0 END) AS total_izin,
  SUM(CASE WHEN a.status = 'sekolah' THEN 1 ELSE 0 END) AS total_sekolah,
  SUM(CASE WHEN a.status = 'alpha' THEN 1 ELSE 0 END) AS total_alpha,
  SUM(CASE WHEN a.status = 'libur' THEN 1 ELSE 0 END) AS total_libur
FROM `users` u
LEFT JOIN `profiles` p ON p.user_id = u.id
LEFT JOIN `attendance_entries` a ON a.user_id = u.id
WHERE u.role = 'user' AND u.merged_into IS NULL
GROUP BY u.id, p.nama_lengkap, u.name, p.asal_instansi, p.unit_penempatan, DATE_FORMAT(a.tanggal, '%Y-%m');

-- =============================================================================
-- DATA CONTOH (SEED DATA) — Aman untuk uji coba / demonstrasi
-- =============================================================================

INSERT INTO `users` (`id`, `sub`, `name`, `email`, `username`, `role`, `provider`, `password_hash`, `merged_into`, `last_login_at`) VALUES
(1, 'admin', 'Administrator PKL JAYA', 'admin@pkljaya.my.id', 'admin', 'admin', 'local', 'scrypt$demo_salt$demo_hash_placeholder', NULL, '2026-12-14 07:15:00'),
(2, '110511364177762474318', 'Davin Mandala Saputra', 'davin089657@gmail.com', NULL, 'user', 'google', NULL, NULL, '2026-12-14 07:20:00'),
(3, '113908928766763364732', 'Sabari Irfan', 'sabariirfan2@gmail.com', NULL, 'user', 'google+local', 'scrypt$demo_salt$demo_hash_placeholder', NULL, '2026-12-14 07:25:00');

INSERT INTO `profiles` (`user_id`, `nama_lengkap`, `asal_instansi`, `jurusan`, `unit_penempatan`, `periode_magang`, `tanggal_masuk`) VALUES
(2, 'Davin Mandala Saputra', 'SMK Al Madani Pontianak', 'Rekayasa Perangkat Lunak (RPL)', 'Airport Technology', 'Juni - Desember 2026', '2026-07-13'),
(3, 'Sabari Irfan', 'SMK Al Madani Pontianak', 'Rekayasa Perangkat Lunak (RPL)', 'Airport Technology', 'Juni - Desember 2026', '2026-07-13');

INSERT INTO `geofence_settings` (`id`, `nama_lokasi`, `latitude`, `longitude`, `radius_meter`, `updated_by`) VALUES
(1, 'PT Angkasa Pura Indonesia KC Bandara Supadio (Unit Airport Technology)', -0.143367, 109.404116, 50, 1);

INSERT INTO `attendance_entries` (`entry_uid`, `user_id`, `tanggal`, `status`, `jam_statik_masuk`, `jam_realtime_masuk`, `jam_keluar`, `kegiatan`, `keterangan`, `sumber_input`) VALUES
('att_20261201_001', 2, '2026-12-01', 'masuk', '07:30', '07:22', '16:30', 'Monitoring jaringan & pengecekan perangkat operasional bandara', '', 'geofence'),
('att_20261202_002', 2, '2026-12-02', 'masuk', '07:30', '07:18', '16:30', 'Pemeliharaan komputer kerja dan dokumentasi log harian', '', 'geofence'),
('att_20261203_003', 2, '2026-12-03', 'sakit', NULL, NULL, NULL, 'Sakit', 'Istirahat di rumah (demam)', 'manual_user'),
('att_20261204_004', 2, '2026-12-04', 'masuk', '07:30', '07:25', '15:30', 'Pengujian aplikasi absensi dan rekap mingguan', '', 'geofence'),
('att_20261207_005', 2, '2026-12-07', 'masuk', '07:30', '07:20', '16:30', 'Pendampingan troubleshooting sistem internal unit', '', 'geofence'),
('att_20261207_006', 3, '2026-12-07', 'masuk', '07:30', '07:26', '16:30', 'Pengecekan kabel LAN dan rekap inventaris perangkat', 'Diinputkan oleh admin', 'admin');

INSERT INTO `daily_reports` (`report_uid`, `user_id`, `judul`, `unit_pengirim`, `tanggal_laporan`, `prioritas`, `deskripsi`, `foto_path`) VALUES
('rep_20261201_001', 2, 'Monitoring Jaringan Terminal', 'Airport Technology', '2026-12-01', 'Tinggi', 'Melakukan pengecekan konektivitas switch dan access point pada ruang operasional terminal.', '/uploads/sample_monitoring.jpg'),
('rep_20261202_002', 2, 'Pemeliharaan PC Operasional', 'Airport Technology', '2026-12-02', 'Sedang', 'Membersihkan sistem, update patch keamanan, dan pengecekan perangkat input/output.', '/uploads/sample_maintenance.jpg'),
('rep_20261204_003', 2, 'Pengujian Aplikasi Absensi PKL', 'Airport Technology', '2026-12-04', 'Tinggi', 'Menguji deteksi geofence GPS radius 50m dan ekspor format Excel daftar hadir resmi.', '/uploads/sample_testing.jpg');

INSERT INTO `custom_statuses` (`user_id`, `label`) VALUES
(2, 'Bimbingan / Urusan Sekolah'),
(2, 'Tugas / Kegiatan Luar Kantor');

INSERT INTO `quick_templates` (`user_id`, `isi_template`) VALUES
(2, 'Melakukan pengecekan rutin sistem dan perangkat kantor.'),
(2, 'Membantu staf unit Airport Technology dalam pemeliharaan perangkat IT.');

SET FOREIGN_KEY_CHECKS = 1;
