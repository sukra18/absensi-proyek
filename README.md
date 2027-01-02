# Absensi Pekerja Lapangan

Aplikasi absensi harian pekerja proyek untuk mandor/pelaksana lapangan. Frontend statis di GitHub Pages, backend Google Apps Script, data di Google Sheets, foto bukti di Google Drive.

**Live:** https://sukra18.github.io/absensi-proyek/

## Fitur

- Login PIN per proyek atau PIN admin; sesi memakai token 6 jam, PIN tidak dikirim lewat URL.
- Absensi per proyek + mandor: Full (1), Setengah Hari (0,5), Absen (0).
- Lembur 0–12 jam, uang makan otomatis untuk lembur ≥7 jam (dengan aturan zona kerja ME/Workshop; pekerja Mandor Sukarmin tidak dapat uang makan, kecuali mandor itu sendiri).
- Catatan per pekerja, foto kelompok, dan koordinat GPS.
- Draft autosave: perubahan belum terkirim tetap ada setelah refresh/sinyal putus; hilang setelah kirim sukses atau logout.
- Tambah mandor/pekerja baru tanpa membuka spreadsheet; mandor baru ditambahkan ke `Master_Proyek` pada proyek/bidang yang sesuai sehingga ikut daftar mandor proyek.
- Dropdown dan filter rekap dinamis: `Proyek_Default`, `Nama_Mandor`, filter `Rekap_Mingguan`, dan filter `Rekap_Upah` mengikuti proyek/mandor aktif di `Master_Proyek`. Filter mandor di `Rekap_Mingguan` (`F4`) dan `Rekap_Upah` (`K3`) otomatis menyesuaikan proyek dan bidang yang dipilih.
- Riwayat read-only: filter tanggal, proyek, mandor, bidang; tampilan per tanggal atau per pekerja; ringkasan HOK, lembur, dan uang makan.
- Admin bisa menggeser kartu pekerja (drag handle atau tombol panah pada handle) untuk mengatur urutan tampilan/urutan kirim per perangkat; urutan tersimpan di `localStorage` grup proyek/mandor/bidang.
- Urutan baris `Rekap_Mingguan` dan `Rekap_Upah` mengikuti role: Mandor, Kepala Tukang, Tukang, lalu Kenek/Kuli.
- Tampilan responsif untuk HP, termasuk indikator offline, tombol kirim mengambang yang mengikuti scroll, dan tombol muat ulang dari server.

## Arsitektur

```text
Browser (GitHub Pages)
  index.html + app-*.js + style*.css
          |
          | POST JSON (token sesi)
          v
Google Apps Script (Code.gs)
          |
          +--> Google Sheets  : Master_Proyek, Master_Pekerja, Log_Absensi,
          |                     Rekap_Mingguan, Rekap_Upah
          +--> Google Drive   : foto bukti per bidang (Sipil / ME)
```

- `Code.gs` **tidak ada di repo** (gitignored). File itu disalin manual ke editor Apps Script yang terikat ke spreadsheet.
- Frontend tidak memakai framework/build step. Semua file statis, cukup push ke `main`; GitHub Pages menyajikan dari root.
- API selalu `POST` dengan `Content-Type: text/plain;charset=utf-8` untuk menghindari preflight CORS.

## Struktur File

| File | Fungsi |
| --- | --- |
| `index.html` | Halaman login PIN + form absensi. |
| `riwayat.html` | Halaman riwayat absensi (read-only). |
| `app-core.js` | API client, token sesi, state global, draft, notifikasi, navigasi. |
| `app-pekerja.js` | Filter proyek/mandor/bidang, render kartu pekerja, status/lembur/uang makan. |
| `app-kirim.js` | Foto + kompresi, GPS, konfirmasi kirim, muat ulang, modal tambah pekerja/mandor. |
| `app-riwayat.js` | Muat dan render riwayat, filter, ringkasan, mode per tanggal/per pekerja. |
| `style.css` | Style halaman absensi. |
| `style-riwayat.css` | Style khusus halaman riwayat. |
| `assets/` | Ikon navigasi. |
| `Code.gs` | Backend Apps Script; **lokal saja**, tidak di-commit. |

## Alur Auth

1. User memasukkan PIN di `index.html`.
2. Frontend `POST { action: "login", pin }` ke Apps Script.
3. Server memverifikasi PIN admin (Script Properties `PIN_MASTER`) atau `PIN_Proyek` di `Master_Proyek`, lalu menerbitkan token acak yang disimpan di `CacheService` selama 6 jam.
4. Semua request berikutnya mengirim `token`; `muat_data`, `tambah_pekerja`, `kirim_absensi`, dan `keluar` tidak lagi membawa PIN.
5. Otorisasi dicek ulang terhadap `Master_Proyek` (cache 30 detik; `onEdit` pada `Master_Proyek` menghapus cache) sehingga perubahan status/bidang/PIN proyek membatalkan akses token lama.
6. `doGet` dinonaktifkan. Tidak ada PIN di query string atau URL.
7. Pembatasan percobaan: 10 PIN salah per PIN → kunci 5 menit; 50 PIN salah total → kunci global 5 menit.
8. Foto baru disimpan privat di Drive (tanpa `ANYONE_WITH_LINK`).

## Menjalankan Frontend Lokal

Tidak perlu install dependency.

```bash
git clone https://github.com/sukra18/absensi-proyek.git
cd absensi-proyek
python -m http.server 8080
```

Buka `http://localhost:8080`. Jangan buka `index.html` lewat `file://` karena fetch ke Apps Script dan `sessionStorage` bisa diblokir browser.

Frontend lokal tetap memakai backend Apps Script yang sudah dideploy, jadi PIN yang valid tetap diperlukan.

## Konfigurasi Backend

Backend dibuat sebagai Apps Script yang terikat (bound) ke spreadsheet.

1. Buka spreadsheet → **Extensions → Apps Script**.
2. Tempel isi `Code.gs` lokal.
3. Set **Script Properties**:
   - `PIN_MASTER` — PIN admin.
4. Sesuaikan `CONFIG` di bagian atas `Code.gs` bila perlu:
   - `SHEET_PROYEK`, `SHEET_MASTER`, `SHEET_LOG`
   - `FOLDER_FOTO_SIPIL`, `FOLDER_FOTO_ME`
   - `TIMEZONE` (default `Asia/Jakarta`)
5. Simpan, lalu jalankan sekali fungsi **`sinkronValidasiProyekPekerja()`** dari editor Apps Script. Fungsi ini mengisi daftar helper dan validasi dropdown/filter dari `Master_Proyek`. Tanpa langkah ini dropdown/filter rekap masih memakai daftar lama.
6. Deploy → **New deployment** → **Web app**:
   - Execute as: **Me**
   - Who has access: **Anyone**
7. Salin URL `/exec` ke `URL_GAS` di `app-core.js`.

### Spreadsheet

Tab utama yang dipakai backend:

- `Master_Proyek` — daftar proyek, pelaksana, status, PIN proyek, bidang, mandor, zona kerja.
  - Header dicari dari baris yang memuat `Nama_Proyek`.
  - Dipakai sebagai satu-satunya sumber daftar proyek aktif dan mandor untuk dropdown/filter.
- `Master_Pekerja` — data pekerja dan mandor.
  - Header baris 1 wajib berurutan A–K: `ID_Pekerja`, `Nama_Pekerja`, `Keahlian`, `Proyek_Default`, `Nama_Mandor`, `Status`, `Upah_Harian`, `Tarif_Lembur_Per_Jam`, `Tarif_Uang_Makan`, `Bidang`, `Tarif_Transport`. Backend membatalkan penulisan bila urutan berubah.
  - Kolom helper tersembunyi N–S diisi otomatis oleh `sinkronValidasiProyekPekerja()`: `Daftar_Proyek_Valid` (N), `Daftar_Mandor_Valid` (O), `Filter_Proyek_Rekap` (P), `Filter_Mandor_Rekap` (Q), `Mandor_Rekap_Mingguan` (R), `Mandor_Rekap_Upah` (S). Jangan diisi manual.
  - Dropdown `Proyek_Default` (D) dan `Nama_Mandor` (E) memakai kolom N dan O.
  - Kolom R/S berisi daftar nama mandor yang cocok dengan proyek dan bidang terpilih di masing-masing sheet rekap (tanpa opsi `Semua Mandor`); `onEdit` pada `F3`/`F6` (Rekap_Mingguan) dan `H3`/`N3` (Rekap_Upah) memperbarui daftar R/S dan memilih mandor pertama yang valid bila nilai lama tidak ada di kombinasi baru.
- `Log_Absensi` — satu baris per pekerja per tanggal. Saat muat data, riwayat, atau kirim absensi, server hanya memindai kolom Tanggal lalu mengambil baris yang tanggalnya cocok (`bacaLogRentang`), bukan seluruh log; format tanggal di-cache per nilai unik.
  - Backend menulis kolom A–O. Kolom O `Pengabsen` berisi `Admin` untuk PIN master atau nama pelaksana `Master_Proyek` untuk PIN proyek; kirim ulang/koreksi mengikuti pengirim terakhir.
  - Kolom P–Y adalah formula/ARRAYFORMULA lama (sebelumnya O–X); jangan ditimpa skrip. Migrasi sisip kolom O dijalankan sekali dengan `migrasiTambahKolomPengabsen()`; format/border O–Y dirapikan dengan `rapikanFormatKolomLog()` dan ikut diterapkan skrip saat ada baris absensi baru.
- `Rekap_Mingguan` — rekap mingguan; filter proyek di `F3`, mandor di `F4`, bidang di `F6`, data mulai baris 9, baris total `JUMLAH UPAH / TOTAL MINGGUAN` dirapikan otomatis (`rapikanBarisRekap`). Urutan ID di kolom B ditulis oleh `tulisUrutkanRekap()` mengikuti role setelah filter berubah/sinkron; kolom C dan perhitungan tetap formula.
- `Rekap_Upah` — rekap upah; filter proyek di `H3`, mandor di `K3`, bidang di `N3`, data mulai baris 11. `tulisUrutkanRekap()` menulis ulang kolom A–H (identitas + tarif) sesuai role/filter; kolom I–O tetap formula.
- `Master_Zona` dan `Log_Transport_PP` hanya direferensikan formula sheet; skrip tidak membuka/menulis kedua tab itu.

Filter `Rekap_Mingguan` dan `Rekap_Upah` memakai validasi rentang ke kolom helper P/R dan P/S, jadi perubahan di `Master_Proyek` (proyek/mandor aktif baru) cukup disinkronkan lewat `sinkronValidasiProyekPekerja()`. Edit pada `Master_Proyek` juga memicu sinkron lewat `onEdit`. Saat filter proyek atau bidang diubah (`Rekap_Mingguan!F3`/`F6` atau `Rekap_Upah!H3`/`N3`), `onEdit` membangun ulang daftar mandor kolom R/S sesuai proyek dan bidang terpilih. Bila proyek yang sedang dipilih sudah nonaktif/dihapus, sinkronisasi mereset filter proyek ke `Semua Proyek`.

## Deploy

### Frontend

```bash
git add .
git commit -m "update"
git push origin main
```

GitHub Pages akan memperbarui halaman dari branch `main`. Setelah deploy, lakukan hard refresh (`Ctrl+Shift+R`) karena file JS/CSS memakai query versi. Jika mengubah JS, naikkan juga query versi di `index.html`/`riwayat.html`.

### Backend

`Code.gs` tidak ikut `git push`. Setiap perubahan backend:

1. Tempel ulang `Code.gs` ke editor Apps Script.
2. **Deploy → Manage deployments → Edit → New version → Deploy**.
3. Untuk perubahan skema `Log_Absensi` (kolom `Pengabsen`), jalankan `migrasiTambahKolomPengabsen()` sekali sebelum mengirim absensi.
4. Jika mengubah logika dropdown/filter, urutan rekap, atau struktur `Master_Proyek`, jalankan `sinkronValidasiProyekPekerja()` sekali dari editor. Fungsi ini juga menulis ulang urutan baris rekap sesuai filter yang sedang aktif.
5. Pastikan URL `/exec` tidak berubah. Kalau berubah, update `URL_GAS` di `app-core.js`.

## Catatan Keamanan

- Jangan commit `Code.gs`, PIN, token, client secret, atau ID folder Drive ke repo.
- PIN proyek saat ini 4 digit. Untuk produksi yang lebih aman, ganti ke 6 digit di `Master_Proyek` dan sesuaikan `maxlength` di `index.html`.
- Foto lama yang pernah dibagikan publik tidak otomatis menjadi privat; audit sharing folder Drive bila perlu.
- Token sesi disimpan di `sessionStorage` tab. Logout mencabut token di server, tetapi token tetap valid sampai kedaluwarsa bila request `keluar` gagal.

## Lisensi

Belum ada lisensi. Repo ini dipakai internal untuk operasional proyek.
