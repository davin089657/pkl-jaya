# PKL JAYA — Aplikasi Manajemen Absensi Geofence GPS & Kegiatan Harian Magang

Aplikasi lintas platform (**Web** & **Android APK**) untuk pencatatan kehadiran otomatis berbasis lokasi (**Geofence GPS**), logbook kegiatan harian, panel pemantauan Admin/Pembimbing, serta ekspor otomatis daftar hadir bulanan ke format Excel (`.xlsx`) resmi instansi.

Dikembangkan sebagai **Proyek Praktik Kerja Lapangan (Prakerin)** Kelas XII Rekayasa Perangkat Lunak (RPL) **SMK Al Madani Pontianak** di **Unit Airport Technology — PT Angkasa Pura Indonesia (Persero) KC Bandara Internasional Supadio Pontianak**.

- **Web Live:** https://pkljaya.my.id
- **Tim Pengembang:** Davin Mandala Saputra (Ketua) & Sabari Irfan (Anggota)
- **Guru Pembimbing:** Siti Mustiani & Nova (SMK Al Madani Pontianak)
- **Pembimbing Lapangan:** Alf Elhakam (Unit Airport Technology)

---

## Fitur Utama

- **Autentikasi & Sinkronisasi Penuh Web ↔ APK:**
  - Login dengan **Google OAuth 2.0** maupun **Email & Password** (`scrypt` + salt acak, token `HMAC-SHA256`).
  - **Penyatuan Otomatis Akun (`google+local`):** Jika peserta pernah mendaftar lewat Email/Password lalu masuk lewat Google dengan email yang sama, data absensi, kegiatan, profil, foto, dan password otomatis digabung ke satu akun tanpa memutus sesi perangkat lama (`mergedInto`).
  - Deteksi otomatis *in-app browser* (Instagram/TikTok/Facebook) agar login Google tidak terblokir.
- **Absensi Geofence GPS Otomatis (1× per Hari):**
  - Mendeteksi kedatangan peserta secara otomatis menggunakan rumus **Haversine** dalam radius kantor (foreground Web/APK & background APK).
  - **Sabtu & Minggu Otomatis Libur** tanpa perlu diisi manual.
  - Pengisian **Sakit / Izin / Kegiatan Sekolah** untuk tanggal yang sudah lewat maupun rentang multi-hari (status *Masuk* terkunci khusus hari ini untuk mencegah manipulasi).
  - Penanganan izin lokasi ditolak lengkap dengan tombol buka pengaturan & fallback transparan.
- **Ekspor Daftar Hadir Excel (`.xlsx`) Resmi:**
  - 1 klik menghasilkan file Excel berformat rapi lengkap dengan profil peserta, jam statik vs realtime, warna status, dan hari akhir pekan otomatis terisi Libur.
- **Kegiatan Harian (CRUD + Foto + Pencarian):**
  - Tambah, ubah, hapus, pencarian kata kunci, filter bulan, template cepat, draf foto, dan riwayat kiriman (*History*).
- **Panel Admin & Peta Interaktif Geofence:**
  - Atur koordinat & radius area kantor lewat peta OpenStreetMap interaktif, GPS, atau tempel tautan Google Maps.
  - Kelola peserta, tambah peserta pra-buat (`+ Tambah Peserta`), serta input/edit absensi langsung (`+ Absen`).
- **Keamanan & Keandalan Data:**
  - *Safe Merge* di server (mencegah data lama tertimpa saat login di perangkat baru) & backup otomatis harian 14 hari.
  - Rate limiting, validasi magic-byte unggahan gambar, kompresi Brotli/Gzip, preload font ikon, dan header keamanan HTTP (`CSP`, `HSTS`, `X-Frame-Options`).

---

## Teknologi yang Digunakan

- **Frontend (Web & Android APK):** React Native `0.81`, Expo SDK `54` (TypeScript), React Navigation, React Native Paper, `expo-location`, `expo-task-manager`, `@react-native-google-signin/google-signin`, `xlsx-js-style`
- **Backend Server:** Node.js REST API (`server/index.js`) + OpenStreetMap Tile Proxy
- **Database:** Skema relasional MySQL 8.0+ / MariaDB (`database/pkl_jaya.sql`) + penyimpanan runtime JSON per-user dengan auto-backup harian

---

## Cara Menjalankan Secara Lokal

1. **Install dependensi:**
   ```bash
   npm install
   ```
2. **Konfigurasi environment:**
   Salin `.env.example` menjadi `.env` lalu sesuaikan nilainya (jangan pernah commit `.env`):
   ```bash
   cp .env.example .env
   ```
3. **Impor skema database (opsional untuk MySQL/MariaDB):**
   Impor file [`database/pkl_jaya.sql`](database/pkl_jaya.sql) ke phpMyAdmin atau MySQL CLI.
4. **Jalankan backend server:**
   ```bash
   node server/index.js
   ```
5. **Jalankan frontend Expo (Web / Android):**
   ```bash
   npm run web
   # atau
   npm run android
   ```

---

## Struktur Proyek

```text
├── App.tsx                  # Entry point aplikasi
├── app.json                 # Konfigurasi Expo (Web & Android)
├── database/
│   └── pkl_jaya.sql         # Skema database MySQL/MariaDB (7 tabel + 1 view)
├── public/
│   └── index.html           # Template HTML Expo Web
├── server/
│   └── index.js             # Backend Node.js REST API & Safe-Merge storage
├── src/
│   ├── components/          # Komponen UI (AttendanceBanner, dll.)
│   ├── lib/                 # Auth, Sync, Geofence GPS, Profil, Responsif
│   ├── navigation/          # Navigasi Tab & Stack
│   └── screens/             # Login, Beranda, Laporan Absensi, Kegiatan, Profil, Admin
└── .env.example             # Template variabel lingkungan (tanpa rahasia)
```
