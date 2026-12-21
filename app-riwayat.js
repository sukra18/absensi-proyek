// app-riwayat.js — Halaman riwayat absensi (read-only)
// Bergantung pada app-core.js: $, esc, notif, getTodayStr, fetchTimeout, postApi, currentToken

let riwayatData = [];
let riwayatRingkasan = null;
let riwayatMandor = [];
let modeTampil = "tanggal";   // "tanggal" | "pekerja"
let timerRenderRiwayat = null;
const BATAS_HARI_AWAL = 7;
const BATAS_PEKERJA_AWAL = 30;
let batasHari = BATAS_HARI_AWAL;
let batasPekerja = BATAS_PEKERJA_AWAL;

// Pencarian diketik: tunda render 180 ms agar daftar 1000+ baris tidak
// dihitung ulang tiap ketikan di HP.
function renderRiwayatDebounced() {
  clearTimeout(timerRenderRiwayat);
  timerRenderRiwayat = setTimeout(() => {
    timerRenderRiwayat = null;
    renderRiwayat();
  }, 180);
}

// Kotak status inline di area daftar: kosong / error / tidak cocok filter.
// (pengganti alert untuk hasil riwayat; banner tetap untuk galat input)
function tampilStateRiwayat(jenis) {
  const el = $("daftarRiwayat");
  if (!el) return;
  const kotak = {
    kosong: `<i class="bi bi-calendar-x state-ikon" aria-hidden="true"></i>
      <strong>Tidak ada absensi pada rentang ini</strong>
      <span>Coba rentang tanggal lain, lalu tekan Tampilkan.</span>`,
    error: `<i class="bi bi-wifi-off state-ikon" aria-hidden="true"></i>
      <strong>Riwayat tidak bisa dimuat</strong>
      <span>Periksa sinyal internet, lalu coba lagi.</span>
      <button type="button" class="btn-primary btn-state-aksi" onclick="muatRiwayat()">
        <i class="bi bi-arrow-clockwise"></i> Coba lagi
      </button>`,
    filter: `<i class="bi bi-search state-ikon" aria-hidden="true"></i>
      <strong>Tidak ada yang cocok</strong>
      <span>Coba kata kunci atau mandor lain.</span>`,
  };
  el.innerHTML = `<div class="state-box">${kotak[jenis] || kotak.filter}</div>`;
  const j = $("jumlahBaris");
  if (j) j.textContent = 0;
}

function stateLoadingRiwayat(teks) {
  const el = $("daftarRiwayat");
  if (!el) return;
  el.innerHTML = `<div class="state-box"><span class="spinner" aria-hidden="true"></span><span>${esc(teks || "Memuat riwayat…")}</span></div>`;
  const j = $("jumlahBaris");
  if (j) j.textContent = "…";
}

// Mulai halaman riwayat: PIN sudah diverifikasi di halaman absensi
async function mulaiRiwayat() {
  $('alertBox').style.display = 'none';
  try {
    isiMingguIni();
    $('mainSection').classList.remove('hidden');
    tutupSesiLoading();
    tutupOverlay();
    await muatRiwayat();
  } catch (err) {
    tutupOverlay();
    gagalSesiLoading();
    notif(`Gagal memuat: ${err.message || 'gangguan sinyal'}.`, false);
  }
}

// Default rentang: minggu berjalan, Minggu sampai Sabtu
// (tetap bisa diubah manual oleh pengguna)
function isiMingguIni() {
  const t = getTodayStr();
  const d = new Date(t + "T00:00:00");
  const minggu = new Date(d); // hari Minggu = hari pertama
  minggu.setDate(d.getDate() - d.getDay());
  const sabtu = new Date(minggu);
  sabtu.setDate(minggu.getDate() + 6);
  const fmt = (x) =>
    `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
  $('inputDari').value = fmt(minggu);
  $('inputSampai').value = fmt(sabtu);
}

async function muatRiwayat() {
  const dari = $('inputDari').value;
  const sampai = $('inputSampai').value;

  if (!dari || !sampai) return notif("Isi tanggal awal dan akhir terlebih dahulu.", false);
  if (dari > sampai) return notif("Tanggal awal tidak boleh melebihi tanggal akhir.", false);

  const btn = $('btnMuat');
  btn.disabled = true;
  btn.innerHTML = `<i class="bi bi-hourglass-split"></i> Memuat...`;
  const kartu = $('cardDaftar');
  if (kartu) kartu.style.display = 'block';
  stateLoadingRiwayat();

  try {
    const proyekFilter = $('selectProyekFilter') ? $('selectProyekFilter').value : '';
    const data = await muatData({
      mode: "riwayat", dari, sampai, proyek: proyekFilter
    });

    if (data.status !== "success") {
      if (/sesi/i.test(data.message || "")) {
        gagalSesiLoading();
        return;
      }
      tampilStateRiwayat("error");
      return notif(data.message || "Gagal memuat riwayat.", false);
    }

    riwayatData = data.daftar_riwayat || [];
    riwayatRingkasan = data.ringkasan || null;

    // Halaman riwayat tidak lewat verifikasiPin(), jadi status admin harus
    // diambil dari respons. Daftar proyek diakumulasi dari hasil: server
    // tidak mengirim daftar_proyek di mode=riwayat, dan kalau filter proyek
    // dipakai hasilnya tinggal satu proyek — pilihan lama jangan hilang.
    isAdmin = Boolean(data.is_admin);
    const namaProyek = new Set(daftarProyek.map(p => p.nama_proyek));
    riwayatData.forEach(r => { if (r.nama_proyek) namaProyek.add(r.nama_proyek); });
    daftarProyek = [...namaProyek].sort().map(n => ({ nama_proyek: n }));
    isiSelectProyek();

    // Kumpulan mandor & tanggal untuk filter
    riwayatMandor = [...new Set(riwayatData.map(r => r.nama_mandor).filter(Boolean))].sort();

    isiSelectMandor();
    batasHari = BATAS_HARI_AWAL;
    batasPekerja = BATAS_PEKERJA_AWAL;
    renderRiwayat();

    $('cardRingkasan').style.display = riwayatRingkasan ? 'block' : 'none';
    $('cardFilter').style.display = riwayatData.length ? 'block' : 'none';
    $('cardDaftar').style.display = 'block';

    if (!riwayatData.length) {
      tampilStateRiwayat("kosong");
    } else {
      $('alertBox').style.display = 'none';
    }
  } catch (err) {
    tampilStateRiwayat("error");
    notif(`Gagal memuat: ${err.message || 'gangguan sinyal'}.`, false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="bi bi-search"></i> Tampilkan`;
  }
}

// Dropdown proyek: admin pilih sendiri, pelaksana terkunci
function isiSelectProyek() {
  const sel = $('selectProyekFilter');
  const wrap = $('wrapProyek');
  if (!isAdmin) {
    if (wrap) wrap.style.display = 'none';
    return;
  }
  const lama = sel.value;
  sel.innerHTML = `<option value="">Semua proyek</option>` +
    daftarProyek.map(p => `<option value="${esc(p.nama_proyek)}">${esc(p.nama_proyek)}</option>`).join('');
  if ([...sel.options].some(o => o.value === lama)) sel.value = lama;
  if (wrap) wrap.style.display = 'block';
  sel.disabled = false;
}

function isiSelectMandor() {
  const sel = $('selectMandorFilter');
  const lama = sel.value;
  sel.innerHTML = `<option value="">Semua mandor</option>` +
    riwayatMandor.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  if (riwayatMandor.includes(lama)) sel.value = lama;
}

// Ringkasan mengikuti hasil filter (mandor/pencarian), bukan total server.
function renderRingkasan(hasil) {
  const data = Array.isArray(hasil) ? hasil : riwayatData;
  const pekerja = new Set(), mandor = new Set(), proyek = new Set();
  let totalHok = 0;

  data.forEach(r => {
    pekerja.add(`${r.id_pekerja || r.nama_pekerja}___${r.nama_proyek || ""}`);
    if (r.nama_mandor) mandor.add(r.nama_mandor);
    if (r.nama_proyek) proyek.add(r.nama_proyek);
    totalHok += r.hok != null ? Number(r.hok) || 0 : Number(r.status_hadir) || 0;
  });

  // Nama proyek ikut filter: satu proyek terpilih tampil namanya, bukan hitungannya.
  const proyekTerpilih = $('selectProyekFilter') ? $('selectProyekFilter').value : '';
  const namaProyekTunggal = proyekTerpilih || (proyek.size === 1 ? [...proyek][0] : '');

  $('isiRingkasan').innerHTML = `
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Jumlah Pekerja</span><strong>${pekerja.size} orang</strong></div>
      <div class="konfirmasi-row"><span>Mandor</span><strong>${mandor.size}</strong></div>
      ${isAdmin ? `<div class="konfirmasi-row"><span>Proyek</span><strong>${namaProyekTunggal ? esc(namaProyekTunggal) : proyek.size + ' proyek'}</strong></div>` : ''}
      ${isAdmin ? `<div class="konfirmasi-row"><span>Jumlah HOK</span><strong>${fmtHok(totalHok)} HOK</strong></div>` : ''}
    </div>
  `;

  // Header proyek: nama proyek terpilih (filter admin) atau proyek pemilik data.
  const elJudul = $('judulProyek');
  if (elJudul) {
    const filterAdmin = isAdmin && proyekTerpilih ? proyekTerpilih : '';
    elJudul.textContent = filterAdmin
      ? `Proyek: ${filterAdmin}`
      : (proyek.size === 1 ? `Proyek: ${[...proyek][0]}` : '');
  }
}

// Warna & label status
function statusInfo(sh) {
  if (sh === 1) return { label: "Full", cls: "badge-full" };
  if (sh === 0.5) return { label: "1/2 Hari", cls: "badge-half" };
  return { label: "Absen", cls: "badge-absen" };
}

// Kode singkat bidang supaya baris ME dan Workshop tidak tertukar.
// Sipil dibiarkan tanpa kode (mayoritas, biar kolom nama tetap ringkas).
function kodeBidang(bidang) {
  const b = String(bidang || "").toUpperCase();
  if (b === "ME") return "ME";
  if (b === "WORKSHOP") return "WS";
  return "";
}

// Ingat pilihan filter mandor/bidang antar kunjungan (localStorage).
const KUNCI_FILTER = "riwayat_filter_v1";
let filterDipulihkan = false;

function pulihkanFilter() {
  if (filterDipulihkan) return;
  filterDipulihkan = true;
  try {
    const simpan = JSON.parse(localStorage.getItem(KUNCI_FILTER) || "{}");
    const mandor = $('selectMandorFilter');
    if (mandor && simpan.mandor && [...mandor.options].some(o => o.value === simpan.mandor)) {
      mandor.value = simpan.mandor;
    }
    const bidang = $('selectBidangFilter');
    if (bidang && simpan.bidang && [...bidang.options].some(o => o.value === simpan.bidang)) {
      bidang.value = simpan.bidang;
    }
  } catch (e) { /* localStorage diblokir: abaikan */ }
}

function simpanFilter() {
  try {
    localStorage.setItem(KUNCI_FILTER, JSON.stringify({
      mandor: $('selectMandorFilter') ? $('selectMandorFilter').value : "",
      bidang: $('selectBidangFilter') ? $('selectBidangFilter').value : ""
    }));
  } catch (e) { /* localStorage diblokir: abaikan */ }
}

// Isi filter bidang sesuai data yang benar-benar ada. Mandor dengan satu
// bidang saja (mis. Marto = Sipil) tidak menampilkan filter sama sekali.
function isiSelectBidang(hasil) {
  const wrap = $('wrapBidangFilter');
  const sel = $('selectBidangFilter');
  if (!wrap || !sel) return "";

  const ada = new Set();
  hasil.forEach(r => {
    const k = kodeBidang(r.bidang);
    if (k) ada.add(k);
  });

  // 0 bidang berkode (semua Sipil) atau cuma 1 macam: filter tidak berguna.
  if (ada.size <= 1) {
    wrap.style.display = 'none';
    sel.value = "";
    return "";
  }

  const lama = sel.value;
  wrap.style.display = 'block';
  sel.innerHTML = `<option value="">Semua bidang</option>` +
    [...ada].sort().map(k => `<option value="${k}">${k === "WS" ? "WS (Workshop)" : k}</option>`).join('');
  sel.value = ada.has(lama) ? lama : "";
  return sel.value;
}

// Lembur efektif dari server (lbr_efektif). Fallback hitung sendiri untuk
// payload lama yang belum punya lbr_efektif.
function lemburEfektif(r) {
  if (r.lbr_efektif != null) return Number(r.lbr_efektif) || 0;
  const jam = Number(r.jam_lembur) || 0;
  const merah = (r.bidang === "ME" || r.bidang === "Workshop") && r.is_tgl_merah;
  return merah ? jam * 1.5 : jam;
}

// Label lembur: tampilkan kali 1,5 bila lembur efektif berbeda dari jam mentah
// ("7 jam lembur (x1,5 = 10,5 jam)"), selaras Rekap_Mingguan.
function labelLembur(r) {
  const jam = Number(r.jam_lembur) || 0;
  const eff = lemburEfektif(r);
  if (eff <= 0) return "";
  const koma = n => fmtHok(n).replace(".", ",");
  return eff !== jam ? `${koma(jam)} jam lembur (x1,5 = ${koma(eff)} jam)` : `${koma(jam)} jam lembur`;
}

function renderRiwayat() {
  pulihkanFilter();
  const q = String($('inputCari').value || "").toLowerCase().trim();
  const mandorFilter = $('selectMandorFilter').value;

  // Filter mandor + pencarian dulu, lalu filter bidang menyesuaikan hasilnya.
  const dasar = riwayatData.filter(r => {
    if (mandorFilter && r.nama_mandor !== mandorFilter) return false;
    if (!q) return true;
    return (r.nama_pekerja || "").toLowerCase().includes(q)
      || (r.nama_mandor || "").toLowerCase().includes(q)
      || (r.keahlian || "").toLowerCase().includes(q)
      || (r.catatan || "").toLowerCase().includes(q);
  });

  const bidangFilter = isiSelectBidang(dasar);
  const hasil = bidangFilter ? dasar.filter(r => kodeBidang(r.bidang) === bidangFilter) : dasar;

  $('jumlahBaris').textContent = hasil.length;
  simpanFilter();
  renderRingkasan(hasil);

  if (!hasil.length) {
    tampilStateRiwayat("filter");
    return;
  }

  $('daftarRiwayat').innerHTML = modeTampil === "pekerja"
    ? renderPerPekerja(hasil, batasPekerja)
    : renderPerTanggal(hasil, batasHari);
}

// Tampilkan lebih banyak tanpa memuat ulang dari server
function tampilkanRiwayatLagi() {
  if (modeTampil === "pekerja") batasPekerja += BATAS_PEKERJA_AWAL;
  else batasHari += BATAS_HARI_AWAL;
  renderRiwayat();
}

// Format bobot HOK: 1 -> "1", 1.5 -> "1.5", 0.75 -> "0.75"
function fmtHok(n) {
  const v = Math.round((Number(n) || 0) * 100) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2).replace(/0$/, "");
}

// ---- MODE 1: dikelompokkan per tanggal, dilipat ----
function renderPerTanggal(hasil, batas = batasHari) {
  const grup = {};
  hasil.forEach(r => {
    if (!grup[r.tanggal]) grup[r.tanggal] = [];
    grup[r.tanggal].push(r);
  });

  const tanggalUrut = Object.keys(grup).sort().reverse(); // terbaru dulu, yang pertama dibuka
  const batasEfektif = qAktif() ? tanggalUrut.length : Math.max(1, batas);
  const tanggalTampil = tanggalUrut.slice(0, batasEfektif);
  const adaLagi = tanggalTampil.length < tanggalUrut.length;

  const html = tanggalTampil.map((tgl, idx) => {
    const [y, m, d] = tgl.split("-").map(Number);
    const labelTgl = new Date(y, m - 1, d).toLocaleDateString("id-ID", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
    const items = grup[tgl].slice().sort(sortPekerja);
    const hokHari = items.reduce((s, r) => s + (r.hok != null ? Number(r.hok) : (Number(r.status_hadir) || 0)), 0);
    // Tanggal terbaru dibuka, sisanya dilipat
    const buka = idx === 0 || qAktif() ? " open" : "";

    return `
      <details class="riwayat-hari"${buka} data-tgl="${tgl}">
        <summary class="riwayat-hari-head">
          <strong>${esc(labelTgl)}</strong>
          <span>${items.length} pekerja${hokHari > 0 ? ` &middot; ${fmtHok(hokHari)} HOK` : ''}</span>
          <i class="bi bi-chevron-down riwayat-chev"></i>
        </summary>
        ${items.map(r => {
          const st = statusInfo(r.status_hadir);
          return `
          <div class="riwayat-item">
            <div class="riwayat-nama">
              <span class="worker-name">${esc(r.nama_pekerja)}</span>
              ${kodeBidang(r.bidang) ? `<span class="rp-kode">${kodeBidang(r.bidang)}</span>` : ''}
              <span class="worker-role">${esc(r.keahlian)}</span>
            </div>
            <div class="riwayat-detail">
              <span class="badge-status ${st.cls}">${st.label}</span>
              ${(r.bidang === 'ME' || r.bidang === 'Workshop') && r.is_tgl_merah && r.hok != null && Number(r.hok) !== Number(r.status_hadir) ? `<span class="riwayat-tag"><i class="bi bi-calculator"></i> ${fmtHok(r.hok)} HR</span>` : ''}
              ${labelLembur(r) ? `<span class="riwayat-tag"><i class="bi bi-clock"></i> ${labelLembur(r)}</span>` : ''}
              ${r.uang_makan === 1 ? `<span class="riwayat-tag"><i class="bi bi-egg-fried"></i> uang makan</span>` : ''}
              ${r.ada_foto ? `<span class="riwayat-tag"><i class="bi bi-camera"></i> foto</span>` : ''}
            </div>
            <div class="riwayat-meta">${esc(r.nama_mandor)}${r.nama_operator ? ' &middot; oleh ' + esc(r.nama_operator) : ''}${isAdmin && r.nama_proyek ? ' &middot; ' + esc(r.nama_proyek) : ''}</div>
            ${r.catatan ? `<div class="riwayat-catatan"><i class="bi bi-chat-left-text"></i> ${esc(r.catatan)}</div>` : ''}
          </div>`;
        }).join('')}
      </details>
    `;
  }).join('');

  const tombol = adaLagi
    ? `<div class="riwayat-loadmore"><button type="button" class="btn-secondary" onclick="tampilkanRiwayatLagi()">Tampilkan ${Math.min(BATAS_HARI_AWAL, tanggalUrut.length - tanggalTampil.length)} hari lagi (${tanggalTampil.length}/${tanggalUrut.length})</button></div>`
    : '';
  return html + tombol;
}

function qAktif() {
  return String($('inputCari').value || "").trim() !== "";
}

// ---- MODE 2: satu baris per pekerja, kolom per tanggal ----
function renderPerPekerja(hasil, batas = batasPekerja) {
  // Kumpulkan pekerja unik + tanggal unik
  const pekerjaMap = {};
  const tanggalSet = new Set();

  hasil.forEach(r => {
    // Kunci ID+Proyek: orang yang sama bisa kerja di beberapa proyek dan
    // jabatannya bisa beda per proyek — jangan digabung.
    const key = `${r.id_pekerja || r.nama_pekerja}___${r.nama_proyek}`;
    if (!pekerjaMap[key]) {
      pekerjaMap[key] = {
        nama: r.nama_pekerja,
        keahlian: r.keahlian,
        proyek: r.nama_proyek,
        mandor: r.nama_mandor,
        bidang: r.bidang || "",
        perTgl: {},
        hok: 0, lembur: 0, makan: 0, hadir: 0
      };
    }
    const p = pekerjaMap[key];
    // Bila ada >1 baris untuk pekerja+tanggal, ambil yang terakhir
    p.perTgl[r.tanggal] = r;
    tanggalSet.add(r.tanggal);
  });

  const pekerjaList = Object.values(pekerjaMap).sort(sortPekerja);
  const tanggalUrut = [...tanggalSet].sort();
  const batasEfektif = qAktif() ? pekerjaList.length : Math.max(1, batas);
  const tampil = pekerjaList.slice(0, batasEfektif);
  const adaLagi = tampil.length < pekerjaList.length;

  // Hitung agregat per pekerja yang tampil
  tampil.forEach(p => {
    Object.values(p.perTgl).forEach(r => {
      const sh = Number(r.status_hadir) || 0;
      p.hok += r.hok != null ? Number(r.hok) : sh;
      p.lembur += lemburEfektif(r);
      if (r.uang_makan === 1) p.makan++;
      if (sh > 0) p.hadir++;
    });
  });

  const headerTgl = tanggalUrut.map(t => {
    const [, m, d] = t.split("-").map(Number);
    return `<th>${d}/${m}</th>`;
  }).join('');

  const baris = tampil.map(p => {
    const sel = tanggalUrut.map(t => {
      const r = p.perTgl[t];
      if (!r) return `<td class="rp-kosong">&middot;</td>`;
      const st = statusInfo(r.status_hadir);
      const jamLembur = lemburEfektif(r);
      const extra = [jamLembur > 0 ? `${fmtHok(jamLembur)}j` : '', r.uang_makan === 1 ? 'M' : ''].filter(Boolean).join('+');
      const hv = r.hok != null && Number(r.hok) !== Number(r.status_hadir);
      const labelSel = hv ? fmtHok(r.hok) : (r.status_hadir === 1 ? '1' : r.status_hadir === 0.5 ? '½' : '0');
      return `<td class="rp-sel ${st.cls}" title="${esc(t)} — ${st.label}${hv ? ' · ' + fmtHok(r.hok) + ' HR' : ''}${extra ? ' · ' + extra : ''}">
        ${labelSel}${extra ? `<small>${extra}</small>` : ''}
      </td>`;
    }).join('');

    return `<tr>
      <th class="rp-nama">${esc(p.nama)}${kodeBidang(p.bidang) ? `<span class="rp-kode">${kodeBidang(p.bidang)}</span>` : ''}</th>
      ${sel}
      <td class="rp-total"><strong>${fmtHok(p.hok)}</strong></td>
    </tr>`;
  }).join('');

  return `
    <div class="rp-wrap">
      <table class="rp-tabel">
        <thead>
          <tr>
            <th class="rp-nama">Pekerja</th>
            ${headerTgl}
            <th class="rp-total">HOK</th>
          </tr>
        </thead>
        <tbody>${baris}</tbody>
      </table>
    </div>
    <p class="rp-ket">
      <strong>1</strong> full &middot; <strong>½</strong> setengah hari &middot; <strong>0</strong> absen &middot;
      <strong>j</strong> jam lembur &middot; <strong>M</strong> uang makan &middot; <strong>&middot;</strong> tidak ada data
    </p>
    ${adaLagi ? `<div class="riwayat-loadmore"><button type="button" class="btn-secondary" onclick="tampilkanRiwayatLagi()">Tampilkan ${Math.min(BATAS_PEKERJA_AWAL, pekerjaList.length - tampil.length)} pekerja lagi (${tampil.length}/${pekerjaList.length})</button></div>` : ''}
  `;
}

// Ganti mode tampilan: per tanggal atau per pekerja
function setMode(mode) {
  modeTampil = mode === "pekerja" ? "pekerja" : "tanggal";
  document.querySelectorAll('.mode-btn').forEach(b => {
    b.classList.toggle('active', b.getAttribute('data-mode') === modeTampil);
  });
  renderRiwayat();
}

function bersihkanCari() {
  $('inputCari').value = "";
  renderRiwayat();
  $('inputCari').focus();
}

function keluarRiwayat() {
  bukaKonfirmasiKeluar("Keluar ke halaman absensi? Sesi PIN akan ditutup, harus masuk lagi, dan draft yang belum dikirim ikut dihapus.", () => {
    postApi("keluar").catch(() => {});
    hapusSemuaDraft();
    try { sessionStorage.removeItem("absensi_token"); } catch (e) {}
    pindahHalaman("index.html", "Membuka form absensi…");
  });
}

// Auto masuk bila token sesi masih tersimpan di tab ini
window.addEventListener("load", () => {
  let token = "";
  try { token = sessionStorage.getItem("absensi_token") || ""; } catch (e) {}
  if (!token) return location.replace("index.html");
  currentToken = token;
  mulaiRiwayat();
});
