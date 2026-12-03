// app-riwayat.js — Halaman riwayat absensi (read-only)
// Bergantung pada app-core.js: $, esc, notif, togglePin, getTodayStr, fetchTimeout, getApi, URL_GAS

let riwayatData = [];
let riwayatPerTanggal = [];
let riwayatRingkasan = null;
let riwayatMandor = [];

// Masuk dengan PIN lalu muat rentang default 7 hari terakhir
async function masukRiwayat() {
  $('alertBox').style.display = 'none';
  const pin = $('inputPin').value.trim();
  if (!pin) return notif("Masukkan PIN Proyek terlebih dahulu.", false);

  const btn = $('btnMasuk');
  btn.disabled = true; btn.textContent = "Memuat...";

  try {
    const data = await getApi(`?pin=${encodeURIComponent(pin)}`);
    if (data.status !== "success") return notif(data.message || "PIN salah.", false);

    currentPin = pin;
    isAdmin = !!data.is_admin;

    daftarProyek = data.daftar_proyek || [];
    isiSelectProyek();

    const proyek = daftarProyek[0] || {};
    if (isAdmin) {
      $('infoProyek').textContent = "Akses Admin — pilih proyek di bawah";
    } else {
      // Pelaksana terkunci ke proyeknya sendiri
      const namaProyek = proyek.nama_proyek || data.proyek_terkunci || '-';
      $('infoProyek').textContent = `Proyek: ${namaProyek}`;
      $('selectProyekFilter').innerHTML = `<option value="${esc(namaProyek)}">${esc(namaProyek)}</option>`;
      $('wrapProyek').style.display = 'block';
      $('selectProyekFilter').disabled = true;
    }

    setRentang(7);
    $('pinSection').classList.add('hidden');
    $('mainSection').classList.remove('hidden');
    await muatRiwayat();
  } catch (err) {
    notif(`Gagal masuk: ${err.message || 'gangguan sinyal'}.`, false);
  } finally {
    btn.disabled = false; btn.textContent = "Masuk";
  }
}

// Isi input tanggal untuk N hari terakhir (termasuk hari ini)
function setRentang(hari) {
  const akhir = getTodayStr();
  const d = new Date(akhir + "T00:00:00");
  d.setDate(d.getDate() - (hari - 1));
  const awal = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  $('inputDari').value = awal;
  $('inputSampai').value = akhir;
}

// Ambil data riwayat dari server
async function muatRiwayat() {
  const dari = $('inputDari').value;
  const sampai = $('inputSampai').value;

  if (!dari || !sampai) return notif("Isi tanggal awal dan akhir terlebih dahulu.", false);
  if (dari > sampai) return notif("Tanggal awal tidak boleh melebihi tanggal akhir.", false);

  const btn = $('btnMuat');
  btn.disabled = true;
  btn.innerHTML = `<i class="bi bi-hourglass-split"></i> Memuat...`;

  try {
    const proyekFilter = $('selectProyekFilter') ? $('selectProyekFilter').value : '';
    const data = await getApi(
      `?pin=${encodeURIComponent(currentPin)}&mode=riwayat&dari=${dari}&sampai=${sampai}` +
      (proyekFilter ? `&proyek=${encodeURIComponent(proyekFilter)}` : '')
    );

    if (data.status !== "success") {
      return notif(data.message || "Gagal memuat riwayat.", false);
    }

    riwayatData = data.daftar_riwayat || [];
    riwayatPerTanggal = data.per_tanggal || [];
    riwayatRingkasan = data.ringkasan || null;

    // Kumpulan mandor & tanggal untuk filter
    riwayatMandor = [...new Set(riwayatData.map(r => r.nama_mandor).filter(Boolean))].sort();

    isiSelectMandor();
    renderRingkasan();
    renderRiwayat();

    $('cardRingkasan').style.display = riwayatRingkasan ? 'block' : 'none';
    $('cardFilter').style.display = riwayatData.length ? 'block' : 'none';
    $('cardDaftar').style.display = 'block';

    if (!riwayatData.length) {
      notif("Tidak ada data absensi pada rentang tanggal ini.", false);
    } else {
      $('alertBox').style.display = 'none';
    }
  } catch (err) {
    notif(`Gagal memuat: ${err.message || 'gangguan sinyal'}.`, false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="bi bi-search"></i> Tampilkan`;
  }
}

// Dropdown proyek: admin pilih sendiri, pelaksana terkunci
function isiSelectProyek() {
  if (!isAdmin) return;
  const sel = $('selectProyekFilter');
  sel.innerHTML = `<option value="">Semua proyek</option>` +
    daftarProyek.map(p => `<option value="${esc(p.nama_proyek)}">${esc(p.nama_proyek)}</option>`).join('');
  $('wrapProyek').style.display = 'block';
  sel.disabled = false;
}

function isiSelectMandor() {
  const sel = $('selectMandorFilter');
  const lama = sel.value;
  sel.innerHTML = `<option value="">Semua mandor</option>` +
    riwayatMandor.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('');
  if (riwayatMandor.includes(lama)) sel.value = lama;
}

function renderRingkasan() {
  const r = riwayatRingkasan;
  if (!r) return;
  const hok = r.total_hok % 1 === 0 ? r.total_hok : r.total_hok.toFixed(1);

  $('isiRingkasan').innerHTML = `
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Total Baris Absensi</span><strong>${r.jumlah_baris}</strong></div>
      <div class="konfirmasi-row"><span>Pekerja Unik</span><strong>${r.jumlah_pekerja} orang</strong></div>
      <div class="konfirmasi-row"><span>Mandor</span><strong>${r.jumlah_mandor}</strong></div>
      ${isAdmin ? `<div class="konfirmasi-row"><span>Proyek</span><strong>${r.jumlah_proyek}</strong></div>` : ''}
    </div>
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Total HOK</span><strong>${hok}</strong></div>
      <div class="konfirmasi-row"><span>Total Lembur</span><span>${r.total_lembur > 0 ? r.total_lembur + ' jam' : '-'}</span></div>
      <div class="konfirmasi-row"><span>Uang Makan</span><span>${r.total_makan > 0 ? r.total_makan + ' orang' : '-'}</span></div>
    </div>
  `;
}

// Warna & label status
function statusInfo(sh) {
  if (sh === 1) return { label: "Full", cls: "badge-full" };
  if (sh === 0.5) return { label: "1/2 Hari", cls: "badge-half" };
  return { label: "Absen", cls: "badge-absen" };
}

function renderRiwayat() {
  const q = String($('inputCari').value || "").toLowerCase().trim();
  const mandorFilter = $('selectMandorFilter').value;

  const hasil = riwayatData.filter(r => {
    if (mandorFilter && r.nama_mandor !== mandorFilter) return false;
    if (!q) return true;
    return (r.nama_pekerja || "").toLowerCase().includes(q)
      || (r.nama_mandor || "").toLowerCase().includes(q)
      || (r.keahlian || "").toLowerCase().includes(q)
      || (r.catatan || "").toLowerCase().includes(q);
  });

  $('jumlahBaris').textContent = hasil.length;

  if (!hasil.length) {
    $('daftarRiwayat').innerHTML = `<p style="color:var(--muted); text-align:center;">Tidak ada data yang cocok dengan filter.</p>`;
    return;
  }

  // Kelompokkan per tanggal
  const grup = {};
  hasil.forEach(r => {
    if (!grup[r.tanggal]) grup[r.tanggal] = [];
    grup[r.tanggal].push(r);
  });

  const tanggalUrut = Object.keys(grup).sort().reverse();

  $('daftarRiwayat').innerHTML = tanggalUrut.map(tgl => {
    const [y, m, d] = tgl.split("-").map(Number);
    const labelTgl = new Date(y, m - 1, d).toLocaleDateString("id-ID", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
    const items = grup[tgl];
    const hokHari = items.reduce((s, r) => s + (Number(r.status_hadir) || 0), 0);

    return `
      <div class="riwayat-hari">
        <div class="riwayat-hari-head">
          <strong>${esc(labelTgl)}</strong>
          <span>${items.length} pekerja &middot; ${hokHari % 1 === 0 ? hokHari : hokHari.toFixed(1)} HOK</span>
        </div>
        ${items.map(r => {
          const st = statusInfo(r.status_hadir);
          return `
          <div class="riwayat-item">
            <div class="riwayat-nama">
              <span class="worker-name">${esc(r.nama_pekerja)}</span>
              <span class="worker-role">${esc(r.keahlian)}</span>
            </div>
            <div class="riwayat-detail">
              <span class="badge-status ${st.cls}">${st.label}</span>
              ${r.jam_lembur > 0 ? `<span class="riwayat-tag"><i class="bi bi-clock"></i> ${r.jam_lembur} jam lembur</span>` : ''}
              ${r.uang_makan === 1 ? `<span class="riwayat-tag"><i class="bi bi-egg-fried"></i> uang makan</span>` : ''}
              ${r.ada_foto ? `<span class="riwayat-tag"><i class="bi bi-camera"></i> foto</span>` : ''}
            </div>
            <div class="riwayat-meta">${esc(r.nama_mandor)}${isAdmin && r.nama_proyek ? ' &middot; ' + esc(r.nama_proyek) : ''}</div>
            ${r.catatan ? `<div class="riwayat-catatan"><i class="bi bi-chat-left-text"></i> ${esc(r.catatan)}</div>` : ''}
          </div>`;
        }).join('')}
      </div>
    `;
  }).join('');
}

function bersihkanCari() {
  $('inputCari').value = "";
  renderRiwayat();
  $('inputCari').focus();
}

function keluarRiwayat() {
  if (!confirm("Keluar dari halaman riwayat?")) return;
  currentPin = "";
  riwayatData = [];
  riwayatPerTanggal = [];
  riwayatRingkasan = null;
  $('inputPin').value = "";
  $('alertBox').style.display = 'none';
  $('mainSection').classList.add('hidden');
  $('pinSection').classList.remove('hidden');
  $('wrapProyek').style.display = 'none';
  $('cardRingkasan').style.display = 'none';
  $('cardFilter').style.display = 'none';
  $('cardDaftar').style.display = 'none';
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
