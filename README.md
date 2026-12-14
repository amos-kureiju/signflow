# SignFlow — Platform Tanda Tangan Dokumen Digital

Aplikasi web tanda tangan dokumen digital berdesain minimalis yang terinspirasi dari [Documenso](https://github.com/documenso/documenso), dibangun dengan **Next.js (App Router + TypeScript)**, **PostgreSQL + Prisma**, **MinIO (S3)**, **`pdf-lib`**, dan **`pdfjs-dist`**.

## Fitur Utama

- **Dashboard & Pengelompokan Folder**: Tarik-lepas (*drag & drop*) berkas PDF langsung ke layar, pengelompokan dokumen ke dalam folder, pencarian cepat, serta filter status (*Perlu Tindakan*, *Menunggu*, *Selesai*, *Draf*, *Ditolak*, *Dibatalkan*).
- **Editor Persiapan Dokumen 3 Langkah**:
  1. **Penerima & Pengaturan**: Mendukung alur penandatanganan **Paralel** maupun **Berurutan**, empat peran penerima (**Penandatangan**, **Penyetuju**, **Pembaca**, **Tembusan/CC**), tombol cepat *Tambahkan Saya*, format tanggal, tenggat waktu, serta URL pengalihan pasca-tanda tangan.
  2. **8 Tipe Kolom Interaktif**: Tempatkan dan atur ukuran kolom *Tanda Tangan*, *Paraf*, *Nama*, *Email*, *Tanggal*, *Teks*, *Centang (Checkbox)*, dan *Pilihan (Dropdown)* lengkap dengan pengaturan label, nilai awal (*prefill*), wajib isi, dan kunci hanya-baca (*read-only*).
  3. **Distribusi Fleksibel**: Kirim undangan via email dengan subjek & pesan kustom, atau terbitkan tautan langsung tanpa pengiriman email.
- **Template & Tautan Tanda Tangan Publik (`/d/[token]`)**: Simpan tata letak dokumen sebagai Template untuk digunakan berulang kali, atau aktifkan satu tautan publik agar pengunjung dapat mengisi identitas dan menandatangani salinan dokumen baru secara mandiri.
- **Kotak Masuk & Tanda Tangan Tersimpan**: Pantau seluruh dokumen yang membutuhkan tindakan Anda di `/inbox`, dan simpan tanda tangan/paraf default di `/settings` untuk pengisian satu klik.
- **Pengalaman Penandatanganan Tanpa Hambatan (`/sign/[token]`)**: Penerima dapat menandatangani tanpa perlu membuat akun, dipandu tombol *Kolom Berikutnya*, mendukung gambar langsung/ketik kursif/unggah gambar, penolakan dokumen disertai alasan, serta halaman lampiran **Sertifikat Penyelesaian** otomatis saat dokumen rampung.

---

## Tampilan Aplikasi

### Dashboard & Manajemen Dokumen
![Dashboard SignFlow](docs/screenshots/02-dashboard.png)

### Editor Persiapan Dokumen (PDF Viewer & Field Overlay)
![Editor Dokumen](docs/screenshots/03-document-editor.png)

### Halaman Penandatanganan Publik
![Halaman Penandatanganan Publik](docs/screenshots/06-public-signing.png)

### Kotak Masuk, Template & Login
| Kotak Masuk (Inbox) | Template | Login |
|---|---|---|
| ![Inbox](docs/screenshots/05-inbox.png) | ![Template](docs/screenshots/04-templates.png) | ![Login](docs/screenshots/01-login.png) |

---

## Cara Menjalankan

### 1. Jalankan Infrastruktur (PostgreSQL, MinIO, Mailpit)
```powershell
docker compose up -d
```
- **PostgreSQL**: `localhost:5433` (atau sesuai `POSTGRES_PORT` di `.env`)
- **MinIO Storage & Console**: http://localhost:9000 / http://localhost:9001 (`minioadmin` / `minioadmin123`)
- **Mailpit Web Inbox**: http://localhost:8025 (SMTP: `localhost:1025`)

### 2. Instal Dependensi & Siapkan Database
```powershell
npm install
npm run cert:generate
npm run db:push
npm run db:seed
```
Akun demo bawaan:
- **Email**: `admin@signflow.local`
- **Kata Sandi**: `DemoSignFlow123!`

### 3. Jalankan Aplikasi
```powershell
npm run dev
```
Buka http://localhost:3000 di browser.

### 4. Pengujian & Build
```powershell
npm run typecheck
npm test
npm run build
```
