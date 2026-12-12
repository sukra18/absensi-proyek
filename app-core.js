// app-core.js - Konfig, util, auth, dan muat data master
// Semua konstanta di paling atas: kalau ada error di bawah, nilai ini sudah terinisialisasi
// dan tidak memicu "Cannot access X before initialization" (TDZ) yang menutupi error asli.
const URL_GAS = "https://script.google.com/macros/s/AKfycby4IBIRGqU-zStYvk-gz2fGhvJhr7zYxlgk11kc5xmzk56Xlv0KQRkHaWwDYlGOjTo/exec";
const TIMEOUT_MS = 30000;
const $ = id => document.getElementById(id);

let currentPin = "", daftarProyek = [], semuaPekerja = [], pekerjaTampil = [], fotoBase64 = "";
let isTambahMandor = false;
let operatorPerMandor = {};
let isAdmin = false;
let bidangAkses = "";   // bidang utama PIN pelaksana ("Sipil"|"ME"), kosong untuk admin
let bidangDiizinkan = []; // daftar bidang boleh diakses PIN ini (ME: ["ME","Workshop"])
let navSengaja = false; // true saat pindah halaman internal (Riwayat/Keluar): penjaga keluar tidak memicu dialog browser

// Tanggal default = hari ini (WIB) — pakai tanggal lokal, jangan toISOString (UTC)
function getTodayStr() {
  const d = new Date();
  const off = d.getTimezoneOffset();
  const wib = new Date(d.getTime() + (off + 420) * 60000);
  return `${wib.getFullYear()}-${String(wib.getMonth() + 1).padStart(2, "0")}-${String(wib.getDate()).padStart(2, "0")}`;
}

function getSelectedTanggal() {
  return $('inputTanggal')?.value || getTodayStr();
}

function updateLabelTanggal() {
  const val = getSelectedTanggal();
  const [y, m, day] = val.split("-").map(Number);
  const d = new Date(y, m - 1, day);
  $('tanggalHariIni').textContent = d.toLocaleDateString("id-ID", {
    weekday: "long", day: "numeric", month: "long", year: "numeric"
  });
}

// Isi label tanggal hari ini bila elemennya ada (tidak semua halaman punya)
if ($('tanggalHariIni')) {
  $('tanggalHariIni').textContent = new Date().toLocaleDateString("id-ID", {
    weekday: "long", day: "numeric", month: "long", year: "numeric"
  });
}

// Helper Urutan Keahlian/Jabatan agar sesama jabatan berkumpul rapi
function getBobotKeahlian(keahlian) {
  const k = (keahlian || '').trim().toLowerCase();
  if (k === 'mandor') return 1;
  if (k === 'kepala tukang') return 2;
  if (k.startsWith('tukang')) return 3;
  if (k === 'kenek' || k === 'kuli') return 4;
  return 5;
}

function sortPekerja(a, b) {
  const bobotA = getBobotKeahlian(a.keahlian);
  const bobotB = getBobotKeahlian(b.keahlian);
  if (bobotA !== bobotB) return bobotA - bobotB;

  const kA = (a.keahlian || '').trim().toLowerCase();
  const kB = (b.keahlian || '').trim().toLowerCase();
  if (kA !== kB) return kA.localeCompare(kB);

  return 0;
}

// Helper Alert
function tutupAlert() {
  const b = $('alertBox');
  if (b) b.style.display = 'none';
}

// Toggle tampil/sembunyikan PIN
function togglePin() {
  const inp = $('inputPin');
  const btn = $('btnLihatPin');
  if (!inp) return;
  const tampil = inp.type === 'password';
  inp.type = tampil ? 'text' : 'password';
  if (btn) {
    btn.innerHTML = `<i class="bi bi-eye${tampil ? '-slash' : ''}"></i>`;
    btn.setAttribute('aria-label', tampil ? 'Sembunyikan PIN' : 'Tampilkan PIN');
    btn.title = tampil ? 'Sembunyikan PIN' : 'Tampilkan PIN';
  }
}

function notif(pesan, sukses = true) {
  const b = $('alertBox');
  b.innerHTML = `
    <span class="alert-text">${esc(pesan)}</span>
    <button type="button" class="alert-close" onclick="tutupAlert()" title="Tutup" aria-label="Tutup"><i class="bi bi-x-lg"></i></button>
  `;
  b.className = 'alert ' + (sukses ? 'alert-success' : 'alert-error');
  b.style.display = 'block';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// Helper Reset Foto (dipanggil saat ganti proyek atau mandor)
function resetFoto() {
  fotoBase64 = "";
  $('previewFoto').style.display = 'none';
  $('previewFoto').src = "";
  $('infoFoto').textContent = "";
  document.querySelectorAll('input[type="file"]').forEach(i => i.value = "");
}

// Helper: escape HTML (termasuk kutip) untuk cegah XSS & atribut rusak di innerHTML
function esc(s) {
  return String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Helper Request API ke Google Apps Script — dengan timeout & retry

async function fetchTimeout(url, opts = {}, timeoutMs = TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal });
  } catch (err) {
    if (err.name === "AbortError") {
      throw new Error(`Server tidak merespons dalam ${timeoutMs / 1000} detik. Periksa sinyal lalu coba lagi.`);
    }
    throw err;
  } finally {
    clearTimeout(t);
  }
}

// GET aman diulang (idempoten). POST tidak diulang otomatis agar tidak dobel simpan.
async function getApi(query, ulang = 1) {
  let err;
  for (let i = 0; i <= ulang; i++) {
    try {
      const res = await fetchTimeout(`${URL_GAS}${query}`);
      if (!res.ok) throw new Error(`Server error ${res.status}`);
      return await res.json();
    } catch (e) {
      err = e;
      if (i < ulang) await new Promise(r => setTimeout(r, 1200));
    }
  }
  throw err;
}

async function postApi(action, data = {}) {
  const res = await fetchTimeout(URL_GAS, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify({ pin: currentPin, action, ...data })
  });
  if (!res.ok) throw new Error(`Server error ${res.status}`);
  return await res.json();
}

// Indikator sinyal: tampilkan pita peringatan saat offline
function pasangIndikatorSinyal() {
  const banner = document.createElement("div");
  banner.id = "bannerOffline";
  banner.className = "banner-offline";
  banner.innerHTML = `<i class="bi bi-wifi-off"></i> Tidak ada koneksi internet. Absensi belum bisa dikirim.`;
  document.body.insertBefore(banner, document.body.firstChild);

  const perbarui = () => {
    banner.style.display = navigator.onLine ? "none" : "flex";
  };
  window.addEventListener("online", perbarui);
  window.addEventListener("offline", perbarui);
  perbarui();
}

// Peringatan jika ada perubahan belum terkirim saat menutup halaman.
// Hanya edit asli yang dihitung — pekerja "Belum Absen" yang belum disentuh
// tidak memicu dialog (dulu: isWorkerChanged menganggapnya berubah).
function adaEditBelumTerkirim() {
  if (typeof pekerjaTampil === "undefined" || !pekerjaTampil.length) return false;
  if (typeof cekStatusPerubahan !== "function") return false;
  return pekerjaTampil.some(p => {
    if (p.sudah_absen) return cekStatusPerubahan(p) === "ubah";
    return p.status_hadir !== 1 ||
      Number(p.jam_lembur || 0) !== 0 ||
      Number(p.uang_makan || 0) !== 0 ||
      String(p.catatan || "").trim() !== "";
  });
}

function pasangPenjagaKeluar() {
  window.addEventListener("beforeunload", e => {
    if (navSengaja) return;
    if (!adaEditBelumTerkirim()) return;
    e.preventDefault();
    e.returnValue = "Ada absensi yang belum dikirim. Yakin ingin keluar?";
    return e.returnValue;
  });
}

// Sembunyikan kartu "Memuat data…" penutup kedip layar PIN
function gagalSesiLoading() {
  tutupSesiLoading();
  try { sessionStorage.removeItem("absensi_pin"); } catch (e) {}
  document.documentElement.classList.remove("sesi-ada");
  const ps = $("pinSection");
  // riwayat.html tak punya layar PIN sendiri -> kembali ke login absensi
  if (ps) ps.classList.remove("hidden");
  else if (!location.pathname.endsWith("index.html")) location.replace("index.html");
}

function tutupSesiLoading() {
  const el = $("sesiLoading");
  if (el) el.style.display = "none";
}

// 1. Verifikasi PIN & Muat Data Master
async function verifikasiPin() {
  $('alertBox').style.display = 'none';
  const pin = $('inputPin').value.trim();
  if (!pin) return notif("Masukkan PIN Proyek terlebih dahulu.", false);

  const btn = $('btnMasuk');
  btn.disabled = true; btn.textContent = "Memuat data...";

  try {
    const data = await getApi(`?pin=${encodeURIComponent(pin)}`);
    if (data.status !== "success") {
      gagalSesiLoading();
      return notif(data.message || "PIN salah.", false);
    }

    tutupSesiLoading();
    currentPin = pin;
    // PIN disimpan per sesi tab agar halaman riwayat tidak minta PIN lagi
    try { sessionStorage.setItem("absensi_pin", pin); } catch (e) {}
    daftarProyek = data.daftar_proyek || [];
    semuaPekerja = (data.daftar_pekerja || []).map(p => {
      const sh = p.status_hadir !== undefined ? p.status_hadir : 1;
      const jl = Number(p.jam_lembur || 0);
      const um = Number(p.uang_makan || 0);
      const ct = p.catatan || "";
      const sudah = !!p.sudah_absen;
      return {
        ...p,
        status_hadir: sh,
        jam_lembur: jl,
        uang_makan: um,
        catatan: ct,
        sudah_absen: sudah,
        _orig_status: sudah ? sh : null,
        _orig_lembur: sudah ? jl : null,
        _orig_makan: sudah ? um : null,
        _orig_catatan: sudah ? ct : null
      };
    });

    operatorPerMandor = data.operator_per_mandor || {};
    bidangAkses = data.bidang_terkunci || "";
    bidangDiizinkan = data.bidang_diizinkan || (bidangAkses ? [bidangAkses] : []);
    isAdmin = Boolean(data.is_admin);
    $('selectProyek').innerHTML = daftarProyek.map(p =>
      `<option value="${esc(p.nama_proyek)}">${esc(p.nama_proyek)}${p.zona_kerja ? ' — ' + esc(p.zona_kerja) : ''}</option>`
    ).join('');

    const labelP = $('labelProyek');
    if (labelP) {
      labelP.textContent = isAdmin
        ? "1. Pilih Proyek / Lokasi (Admin)"
        : (daftarProyek.length > 1 ? "1. Pilih Lokasi Proyek" : "1. Lokasi Proyek");
    }
    $('selectProyek').disabled = !isAdmin && daftarProyek.length <= 1;

    // Set deskripsi foto untuk admin vs pelaksana
    const descFoto = $('descFoto');
    if (descFoto) {
      descFoto.textContent = isAdmin
        ? "Ambil atau pilih foto bersama pekerja grup di lokasi proyek (Opsional untuk Admin)."
        : "Ambil atau pilih foto bersama pekerja grup terpilih di lokasi proyek.";
    }

    // Set date picker ke hari ini — hanya admin bisa ganti tanggal
    $('inputTanggal').value = getTodayStr();
    updateLabelTanggal();
    const wrapTanggal = $('inputTanggal').parentElement.querySelector('.wrap-tanggal') || $('inputTanggal');
    if (isAdmin) {
      $('inputTanggal').style.display = '';
      $('inputTanggal').previousElementSibling.style.display = '';
    } else {
      $('inputTanggal').style.display = 'none';
      $('inputTanggal').previousElementSibling.style.display = 'none';
    }

    onProyekChange();

    $('pinSection').classList.add('hidden');
    $('mainSection').classList.remove('hidden');
  } catch (err) {
    console.error("Gagal verifikasi PIN:", err);
    notif(`Gagal terhubung ke server: ${err.message || 'Periksa sinyal internet.'}`, false);
  } finally {
    btn.disabled = false; btn.textContent = "Masuk";
  }
}

// Ganti tanggal absensi — reload status absen dari server
async function onTanggalChange() {
  updateLabelTanggal();
  if (!currentPin) return;

  try {
    const tgl = getSelectedTanggal();
    const data = await getApi(`?pin=${encodeURIComponent(currentPin)}&tanggal=${tgl}`);
    if (data.status !== "success") return;

    semuaPekerja = (data.daftar_pekerja || []).map(p => {
      const sh = p.status_hadir !== undefined ? p.status_hadir : 1;
      const jl = Number(p.jam_lembur || 0);
      const um = Number(p.uang_makan || 0);
      const ct = p.catatan || "";
      const sudah = !!p.sudah_absen;
      return {
        ...p,
        status_hadir: sh,
        jam_lembur: jl,
        uang_makan: um,
        catatan: ct,
        sudah_absen: sudah,
        _orig_status: sudah ? sh : null,
        _orig_lembur: sudah ? jl : null,
        _orig_makan: sudah ? um : null,
        _orig_catatan: sudah ? ct : null
      };
    });

    operatorPerMandor = data.operator_per_mandor || {};

    // Pertahankan pilihan proyek & mandor saat ini
    const curProyek = $('selectProyek').value;
    const curMandor = $('selectMandor').value;
    onProyekChange(curMandor);
  } catch (err) {
    console.error("Gagal reload tanggal:", err);
  }
}

// Overlay layar penuh untuk transisi pindah halaman (pengganti kedip halaman kosong)
function bukaOverlay(teks) {
  const o = $("overlayNavigasi");
  if (!o) return;
  const t = $("overlayTeks");
  if (t) t.textContent = teks || "Memuat…";
  o.style.display = "flex";
}

function tutupOverlay() {
  const o = $("overlayNavigasi");
  if (o) o.style.display = "none";
}

// Klik Riwayat: konfirmasi dialog app bila ada edit belum terkirim, lalu pindah
function keRiwayat(e) {
  if (e) e.preventDefault();
  if (!adaEditBelumTerkirim()) {
    pindahHalaman("riwayat.html", "Membuka riwayat…");
    return;
  }
  bukaKonfirmasiKeluar("Ada absensi yang belum dikirim. Pindah ke riwayat? Perubahan pada form ini hilang.", () => {
    pindahHalaman("riwayat.html", "Membuka riwayat…");
  });
}

// Pindah halaman dengan overlay. ponytail: timeout 10 detik hanya untuk
// navigasi yang gagal total — bila berhasil, timer ikut musnah bersama
// halaman asal dan overlay di halaman tujuan yang menutup (mulaiRiwayat).
function pindahHalaman(url, teks) {
  navSengaja = true;
  bukaOverlay(teks);
  setTimeout(() => {
    tutupOverlay();
    notif("Halaman belum terbuka. Periksa sinyal, lalu coba lagi.", false);
  }, 10000);
  location.href = url;
}

// Kembali via tombol Back browser (halaman asal di-restore): overlay ditutup, penjaga keluar aktif lagi
window.addEventListener("pageshow", () => {
  navSengaja = false;
  tutupOverlay();
});

// Konfirmasi keluar via dialog aplikasi (pengganti confirm bawaan browser)
function bukaKonfirmasiKeluar(pesan, lanjut) {
  const m = $("modalKeluar");
  if (!m) {
    lanjut();
    return;
  }
  const t = $("keluarPesan");
  if (t) t.textContent = pesan;
  const ok = $("btnKeluarYa");
  if (ok) {
    ok.onclick = () => {
      m.close();
      lanjut();
    };
  }
  if (typeof m.showModal === "function") {
    m.showModal();
    const b = $("btnKeluarBatal");
    if (b) b.focus();
  } else {
    m.setAttribute("open", "");
  }
}

function tutupKonfirmasiKeluar() {
  const m = $("modalKeluar");
  if (m) m.close();
}

// Helper Logout / Keluar & Ganti PIN
function logout() {
  bukaKonfirmasiKeluar("Keluar dari form absensi? PIN harus dimasukkan lagi untuk mengisi absensi.", () => {
    currentPin = "";
    try { sessionStorage.removeItem("absensi_pin"); } catch (e) {}
    document.documentElement.classList.remove("sesi-ada");
    tutupSesiLoading();
    daftarProyek = [];
    semuaPekerja = [];
    pekerjaTampil = [];
    resetFoto();
    $('inputPin').value = "";
    $('alertBox').style.display = 'none';
    $('mainSection').classList.add('hidden');
    $('pinSection').classList.remove('hidden');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });
}


// Inisialisasi: indikator sinyal & penjaga keluar
pasangIndikatorSinyal();
pasangPenjagaKeluar();

// Auto masuk bila PIN sudah tersimpan di sesi tab ini
window.addEventListener("load", () => {
  // Hanya halaman absensi (punya selectProyek), bukan riwayat.html
  if (!$("inputPin") || !$("selectProyek")) return;
  let pin = "";
  try { pin = sessionStorage.getItem("absensi_pin") || ""; } catch (e) {}
  if (!pin) return;
  $("inputPin").value = pin;
  verifikasiPin();
});
