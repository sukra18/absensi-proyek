// app-riwayat.js — Halaman riwayat absensi (read-only)
// Bergantung pada app-core.js: $, esc, notif, togglePin, getTodayStr, fetchTimeout, getApi, URL_GAS

let riwayatData = [];
let riwayatPerTanggal = [];
let riwayatRingkasan = null;
let riwayatMandor = [];
let modeTampil = "tanggal";   // "tanggal" | "pekerja"

// Masuk dengan PIN lalu muat rentang default 7 hari terakhir
async function masukRiwayat() {
  $('alertBox').style.display = 'none';
  const pin = $('inputPin').value.trim();
  if (!pin) return notif("Masukkan PIN Proyek terlebih dahulu.", false);

  const btn = $('btnMasuk');
  btn.disabled = true; btn.textContent = "Memuat...";

  try {
    const data = await getApi(`?pin=${encodeURIComponent(pin)}`);
    if (data.status !== "success") {
      gagalSesiLoading();
      return notif(data.message || "PIN salah.", false);
    }

    tutupSesiLoading();
    currentPin = pin;
    try { sessionStorage.setItem("absensi_pin", pin); } catch (e) {}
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

    // Default: 7 hari terakhir (bisa diubah manual lewat input tanggal)
    isiMingguIni();
    $('pinSection').classList.add('hidden');
    $('mainSection').classList.remove('hidden');
    await muatRiwayat();
  } catch (err) {
    gagalSesiLoading();
    notif(`Gagal masuk: ${err.message || 'gangguan sinyal'}.`, false);
  } finally {
    btn.disabled = false; btn.textContent = "Masuk";
  }
}

// Isi input tanggal untuk minggu berjalan: Minggu s/d Sabtu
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

  $('isiRingkasan').innerHTML = `
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Total Baris Absensi</span><strong>${r.jumlah_baris}</strong></div>
      <div class="konfirmasi-row"><span>Jumlah Pekerja</span><strong>${r.jumlah_pekerja} orang</strong></div>
      <div class="konfirmasi-row"><span>Mandor</span><strong>${r.jumlah_mandor}</strong></div>
      ${isAdmin ? `<div class="konfirmasi-row"><span>Proyek</span><strong>${r.jumlah_proyek}</strong></div>` : ''}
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

  $('daftarRiwayat').innerHTML = modeTampil === "pekerja"
    ? renderPerPekerja(hasil)
    : renderPerTanggal(hasil);
}

// ---- MODE 1: dikelompokkan per tanggal, dilipat ----
function renderPerTanggal(hasil) {
  const grup = {};
  hasil.forEach(r => {
    if (!grup[r.tanggal]) grup[r.tanggal] = [];
    grup[r.tanggal].push(r);
  });

  const tanggalUrut = Object.keys(grup).sort();

  return tanggalUrut.map((tgl, idx) => {
    const [y, m, d] = tgl.split("-").map(Number);
    const labelTgl = new Date(y, m - 1, d).toLocaleDateString("id-ID", {
      weekday: "long", day: "numeric", month: "long", year: "numeric"
    });
    const items = grup[tgl].slice().sort(sortPekerja);
    const hokHari = items.reduce((s, r) => s + (Number(r.status_hadir) || 0), 0);
    // Tanggal terbaru dibuka, sisanya dilipat
    const buka = idx === 0 || qAktif() ? " open" : "";

    return `
      <details class="riwayat-hari"${buka} data-tgl="${tgl}">
        <summary class="riwayat-hari-head">
          <strong>${esc(labelTgl)}</strong>
          <span>${items.length} pekerja &middot; ${hokHari % 1 === 0 ? hokHari : hokHari.toFixed(1)} HOK</span>
          <i class="bi bi-chevron-down riwayat-chev"></i>
        </summary>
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
      </details>
    `;
  }).join('');
}

function qAktif() {
  return String($('inputCari').value || "").trim() !== "";
}

// ---- MODE 2: satu baris per pekerja, kolom per tanggal ----
function renderPerPekerja(hasil) {
  // Kumpulkan pekerja unik + tanggal unik
  const pekerjaMap = {};
  const tanggalSet = new Set();

  hasil.forEach(r => {
    const key = r.id_pekerja || r.nama_pekerja;
    if (!pekerjaMap[key]) {
      pekerjaMap[key] = {
        nama: r.nama_pekerja,
        keahlian: r.keahlian,
        mandor: r.nama_mandor,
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

  // Hitung agregat per pekerja
  pekerjaList.forEach(p => {
    Object.values(p.perTgl).forEach(r => {
      const sh = Number(r.status_hadir) || 0;
      p.hok += sh;
      p.lembur += Number(r.jam_lembur) || 0;
      if (r.uang_makan === 1) p.makan++;
      if (sh > 0) p.hadir++;
    });
  });

  const headerTgl = tanggalUrut.map(t => {
    const [, m, d] = t.split("-").map(Number);
    return `<th>${d}/${m}</th>`;
  }).join('');

  const baris = pekerjaList.map(p => {
    const sel = tanggalUrut.map(t => {
      const r = p.perTgl[t];
      if (!r) return `<td class="rp-kosong">&middot;</td>`;
      const st = statusInfo(r.status_hadir);
      const extra = [
        r.jam_lembur > 0 ? `${r.jam_lembur}j` : '',
        r.uang_makan === 1 ? 'M' : ''
      ].filter(Boolean).join('+');
      return `<td class="rp-sel ${st.cls}" title="${esc(t)} — ${st.label}${extra ? ' · ' + extra : ''}">
        ${r.status_hadir === 1 ? '1' : r.status_hadir === 0.5 ? '½' : '0'}${extra ? `<small>${extra}</small>` : ''}
      </td>`;
    }).join('');

    return `<tr>
      <th class="rp-nama">
        <span>${esc(p.nama)}</span>
        <small>${esc(p.keahlian)}${isAdmin && p.mandor ? ' · ' + esc(p.mandor) : ''}</small>
      </th>
      ${sel}
      <td class="rp-total"><strong>${p.hok % 1 === 0 ? p.hok : p.hok.toFixed(1)}</strong></td>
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
  if (!confirm("Keluar dari halaman riwayat?")) return;
  currentPin = "";
  try { sessionStorage.removeItem("absensi_pin"); } catch (e) {}
  document.documentElement.classList.remove("sesi-ada");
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

// Auto masuk bila PIN sudah tersimpan di sesi tab ini
window.addEventListener("load", () => {
  let pin = "";
  try { pin = sessionStorage.getItem("absensi_pin") || ""; } catch (e) {}
  if (!pin) return;
  $("inputPin").value = pin;
  masukRiwayat();
});
