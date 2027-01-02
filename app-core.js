// app-core.js - Konfig, util, auth, dan muat data master
// Semua konstanta di paling atas: kalau ada error di bawah, nilai ini sudah terinisialisasi
// dan tidak memicu "Cannot access X before initialization" (TDZ) yang menutupi error asli.
const URL_GAS = "https://script.google.com/macros/s/AKfycbxTs6oFKQqWfveaXxHO0KKVH9e_IScq-BN-3bCfW2TUVZF5UWGqXx1PNGjvbAERjoE/exec";
const TIMEOUT_MS = 30000;
const $ = id => document.getElementById(id);

let currentToken = "", daftarProyek = [], semuaPekerja = [], pekerjaTampil = [], fotoBase64 = "";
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
    btn.setAttribute('aria-pressed', tampil ? 'true' : 'false');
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

async function postApi(action, data = {}, pin = "") {
  const body = { action, ...data };
  if (currentToken) body.token = currentToken;
  if (pin) body.pin = pin;
  const res = await fetchTimeout(URL_GAS, {
    method: "POST",
    headers: { "Content-Type": "text/plain;charset=utf-8" },
    body: JSON.stringify(body)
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
  try { sessionStorage.removeItem("absensi_token"); } catch (e) {}
  currentToken = "";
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

// muat_data aman diulang (idempoten, baca saja): 1x coba lagi jeda 1,2 dtk
// bila jaringan kelap-kelip. kirim_absensi TIDAK lewat sini — tidak boleh dobel.
async function muatData(data = {}, ulang = 1) {
  let res = null;
  for (let i = 0; i <= ulang; i++) {
    res = await postApi("muat_data", data).catch(() => null);
    if (res && res.status === "success") return res;
    // Sesi mati tidak ada gunanya diulang — langsung balik ke layar PIN
    if (res && /sesi/i.test(res.message || "")) return res;
    if (i < ulang) await new Promise(r => setTimeout(r, 1200));
  }
  return res || { status: "error", message: "Server tidak merespons." };
}

// Draft autosave: perubahan form tersimpan di localStorage per
// tanggal+proyek+mandor, dipulihkan saat refresh/sinyal putus sebelum kirim.
function kunciDraft() {
  return `${getSelectedTanggal()}|${$('selectProyek').value}|${$('selectMandor').value}`;
}
function bacaDraftSemua() {
  try { return JSON.parse(localStorage.getItem("absensi_draft") || "{}"); }
  catch (e) { return {}; }
}

function simpanDraft() {
  try {
    if (!currentToken || !$("selectMandor").value) return;
    const semua = bacaDraftSemua();
    const rows = {};
    pekerjaTampil.forEach(p => {
      rows[p.id_pekerja || p.nama_pekerja] = {
        s: p.status_hadir, j: p.jam_lembur, m: p.uang_makan, c: p.catatan || ""
      };
    });
    semua[kunciDraft()] = { t: Date.now(), rows };
    // Buang draft lebih tua dari 2 hari
    for (const k of Object.keys(semua)) {
      if (Date.now() - (semua[k].t || 0) > 172800000) delete semua[k];
    }
    localStorage.setItem("absensi_draft", JSON.stringify(semua));
  } catch (e) { /* localStorage diblokir: abaikan */ }
}
function pulihkanDraft() {
  try {
    const semua = bacaDraftSemua();
    const d = semua[kunciDraft()];
    if (!d || Date.now() - d.t > 172800000) return false;
    let dipakai = 0;
    pekerjaTampil.forEach(p => {
      const row = d.rows[p.id_pekerja || p.nama_pekerja];
      if (!row) return;
      dipakai++;
      p.status_hadir = row.s;
      p.jam_lembur = Number(row.j) || 0;
      p.uang_makan = Number(row.m) || 0;
      p.catatan = row.c || "";
    });
    return dipakai > 0;
  } catch (e) { return false; }
}
function hapusSemuaDraft() {
  try { localStorage.removeItem("absensi_draft"); } catch (e) {}
}

function hapusDraftGrup() {
  try {
    const semua = bacaDraftSemua();
    if (semua[kunciDraft()]) {
      delete semua[kunciDraft()];
      localStorage.setItem("absensi_draft", JSON.stringify(semua));
    }
  } catch (e) {}
}

function normalisasiPekerja(p) {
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
}

function terapkanDataAbsensi(data) {
  semuaPekerja = (data.daftar_pekerja || []).map(normalisasiPekerja);
  operatorPerMandor = data.operator_per_mandor || {};
}

// Pasang data hasil muat_data ke UI (dipakai login manual & auto-token).
function pasangDataAwal(data) {
  tutupSesiLoading();
  daftarProyek = data.daftar_proyek || [];
  terapkanDataAbsensi(data);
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

  const descFoto = $('descFoto');
  if (descFoto) {
    descFoto.textContent = isAdmin
      ? "Ambil atau pilih foto bersama pekerja grup di lokasi proyek (Opsional untuk Admin)."
      : "Ambil atau pilih foto bersama pekerja grup terpilih di lokasi proyek.";
  }

  $('inputTanggal').value = getTodayStr();
  updateLabelTanggal();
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
}

// 1. Verifikasi PIN & Muat Data Master
async function verifikasiPin() {
  $('alertBox').style.display = 'none';
  const pin = $('inputPin').value.trim();
  if (!pin) return notif("Masukkan PIN Proyek terlebih dahulu.", false);

  const btn = $('btnMasuk');
  btn.disabled = true; btn.textContent = "Memuat data...";

  try {
    const login = await postApi("login", {}, pin);
    if (login.status !== "success") {
      gagalSesiLoading();
      return notif(login.message || "PIN salah.", false);
    }

    tutupSesiLoading();
    currentToken = login.token;
    // Token sesi disimpan per tab agar halaman riwayat tidak minta PIN lagi
    try { sessionStorage.setItem("absensi_token", currentToken); } catch (e) {}
    // Server sudah mengirim data awal bersama token (hemat satu request).
    let data = login;
    if (!Array.isArray(login.daftar_proyek)) {
      data = await muatData({});
      if (data.status !== "success") {
        gagalSesiLoading();
        return notif(data.message || "Gagal memuat data.", false);
      }
    }

    pasangDataAwal(data);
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
  if (!currentToken) return;

  try {
    const tgl = getSelectedTanggal();
    const data = await muatData({ tanggal: tgl });
    if (data.status !== "success") {
      if (/sesi/i.test(data.message || "")) gagalSesiLoading();
      return;
    }

    terapkanDataAbsensi(data);

    // Pertahankan pilihan proyek & mandor saat ini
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
  bukaKonfirmasiKeluar("Ada absensi yang belum dikirim. Pindah ke riwayat? Perubahan tersimpan sebagai draft dan dipulihkan saat kembali.", () => {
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
  bukaKonfirmasiKeluar("Keluar dari form absensi? PIN harus dimasukkan lagi dan draft yang belum dikirim akan dihapus.", () => {
    postApi("keluar").catch(() => {});
    currentToken = "";
    hapusSemuaDraft();
    try { sessionStorage.removeItem("absensi_token"); } catch (e) {}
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

// Auto masuk bila token sesi masih tersimpan di tab ini
window.addEventListener("load", () => {
  // Hanya halaman absensi (punya selectProyek), bukan riwayat.html
  if (!$("inputPin") || !$("selectProyek")) return;
  let token = "";
  try { token = sessionStorage.getItem("absensi_token") || ""; } catch (e) {}
  if (!token) return;
  currentToken = token;
  // Token 6 jam; kalau sudah mati, muat_data gagal dan user diminta PIN lagi
  muatData({}).then(data => {
    if (data.status !== "success") {
      gagalSesiLoading();
      return;
    }
    pasangDataAwal(data);
  }).catch(() => {});
});
