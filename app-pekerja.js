// app-pekerja.js - Filter proyek/mandor, urutan keahlian, render & aksi kartu
// 2. Filter Proyek & Mandor
function onProyekChange(overrideMandor = "") {
  resetFoto();
  const proyek = $('selectProyek').value;
  const info = daftarProyek.find(p => p.nama_proyek === proyek);
  $('inputOperator').value = info ? info.pelaksana_lapangan : "-";

  // Filter bidang: admin semua bidang; pelaksana hanya bidang yang
  // diizinkan PIN-nya (PIN ME: ME + Workshop; PIN Sipil: Sipil saja).
  const wrapBidang = $('wrapFilterBidang');
  const selFilter = $('selectFilterBidang');
  if (wrapBidang) {
    if (isAdmin) {
      wrapBidang.style.display = 'block';
      if (selFilter) {
        const cur = selFilter.value;
        selFilter.innerHTML =
          '<option value="">Semua bidang</option><option value="Sipil">Sipil</option>' +
          '<option value="ME">ME</option><option value="Workshop">Workshop</option>';
        if ([...selFilter.options].some(o => o.value === cur)) selFilter.value = cur;
      }
    } else if (bidangDiizinkan && bidangDiizinkan.length > 1) {
      wrapBidang.style.display = 'block';
      if (selFilter) {
        const cur = selFilter.value;
        selFilter.innerHTML = bidangDiizinkan.map(b =>
          `<option value="${esc(b)}">${esc(b)}</option>`).join('');
        selFilter.value = bidangDiizinkan.includes(cur) ? cur : bidangDiizinkan[0];
      }
    } else {
      wrapBidang.style.display = 'none';
    }
  }

  // Mandor dari Master_Proyek (kolom Mandor) ikut tampil walau belum ada
  // pekerja di Master_Pekerja untuk proyek ini; digabung dengan mandor pekerja.
  const mandorMaster = info
    ? (Array.isArray(info.mandor_list) && info.mandor_list.length
        ? info.mandor_list
        : (info.mandor ? [info.mandor] : []))
    : [];
  const mandors = [...new Set([
    ...mandorMaster,
    ...semuaPekerja
      .filter(p => (abaikanProyek() || p.proyek_default === proyek) && p.nama_mandor && cocokFilterBidang(p))
      .map(p => p.nama_mandor)
  ].map(namaMandorBaku).filter(Boolean))];
  const sel = $('selectMandor');
  sel.innerHTML = mandors.length
    ? mandors.map(m => `<option value="${esc(m)}">${esc(m)}</option>`).join('')
    : '<option value="">-- Belum ada mandor (+ Mandor Baru) --</option>';

  const targetMandor = namaMandorBaku(overrideMandor);
  if (targetMandor && mandors.includes(targetMandor)) sel.value = targetMandor;
  onMandorChange();
  tampilkanNotifZona();
}

// Tim ME boleh lintas zona: pilihan Lokasi hanya penentu baris log, daftar
// pekerja tetap semua anggota grup mandor (tidak dipotong per proyek_default).
function abaikanProyek() {
  if (isAdmin) return false;
  return bidangDiizinkan.some(b => b === "ME" || b === "Workshop");
}

// Filter bidang aktif. Admin: kosong = semua. Pelaksana: hanya bidang
// yang diizinkan PIN-nya, lalu bila dropdown tampil (>1 bidang) ikuti pilihan.
function cocokFilterBidang(p) {
  const bidangP = p.bidang || "Sipil";
  if (!isAdmin) {
    if (bidangDiizinkan && bidangDiizinkan.length) {
      if (!bidangDiizinkan.includes(bidangP)) return false;
      if (bidangDiizinkan.length <= 1) return true;
    } else {
      return true;
    }
  }
  const f = $('selectFilterBidang') ? $('selectFilterBidang').value : "";
  if (!f) return true;
  return bidangP === f;
}

function onBidangChange() {
  onProyekChange($('selectMandor').value);
}

function namaMandorBaku(nama) {
  const s = String(nama || "").trim();
  if (!s) return "";
  return /^mandor\b/i.test(s) ? s : `Mandor ${s}`;
}

// Urutan kartu khusus admin, disimpan per perangkat/grup. Ini hanya mengubah
// urutan tampilan/urutan kirim di web; belum menulis urutan ke spreadsheet.
function kunciUrutanPekerja() {
  const proyek = $('selectProyek')?.value || "";
  const mandor = $('selectMandor')?.value || "";
  const bidang = $('selectFilterBidang')?.value || "";
  return `urutan_pekerja:v1:${proyek}|${mandor}|${bidang}`;
}

function kunciPekerja(p) {
  return `${p.id_pekerja || ""}|${p.proyek_default || ""}`;
}

function ambilUrutanPekerjaTersimpan() {
  try {
    const raw = localStorage.getItem(kunciUrutanPekerja());
    const arr = raw ? JSON.parse(raw) : [];
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch (_) {
    return [];
  }
}

function simpanUrutanPekerjaTersimpan() {
  try {
    localStorage.setItem(kunciUrutanPekerja(), JSON.stringify(pekerjaTampil.map(kunciPekerja)));
  } catch (_) {}
}

function terapkanUrutanPekerjaTersimpan(list) {
  const order = ambilUrutanPekerjaTersimpan();
  if (!order.length) return list;
  const rank = new Map(order.map((key, i) => [key, i]));
  return list.slice().sort((a, b) => {
    const ia = rank.has(kunciPekerja(a)) ? rank.get(kunciPekerja(a)) : Number.MAX_SAFE_INTEGER;
    const ib = rank.has(kunciPekerja(b)) ? rank.get(kunciPekerja(b)) : Number.MAX_SAFE_INTEGER;
    return ia - ib;
  });
}

function pindahPekerjaPadaUrutan(idx, delta) {
  const tujuan = idx + delta;
  if (!Number.isInteger(idx) || idx < 0 || idx >= pekerjaTampil.length) return;
  if (tujuan < 0 || tujuan >= pekerjaTampil.length) return;
  const [item] = pekerjaTampil.splice(idx, 1);
  pekerjaTampil.splice(tujuan, 0, item);
  simpanUrutanPekerjaTersimpan();
  renderDaftarPekerja();
  setTimeout(() => {
    document.querySelector(`.drag-handle[data-idx="${tujuan}"]`)?.focus();
  }, 0);
}

let geserPekerjaState = null;

function mulaiGeserPekerja(ev, idx) {
  if (!isAdmin || !ev.isPrimary) return;
  const handle = ev.currentTarget;
  const card = handle?.closest?.(".worker-item");
  const list = $("workerList");
  if (!card || !list) return;
  ev.preventDefault();
  ev.stopPropagation();

  const rect = card.getBoundingClientRect();
  const ghost = card.cloneNode(true);
  ghost.classList.add("drag-ghost");
  ghost.style.width = `${rect.width}px`;
  ghost.style.transform = `translate3d(${rect.left}px, ${rect.top}px, 0)`;
  card.querySelectorAll("input, textarea, select").forEach((el, i) => {
    const ghostEl = ghost.querySelectorAll("input, textarea, select")[i];
    if (!ghostEl) return;
    ghostEl.value = el.value;
    if (el.checked) ghostEl.checked = true;
  });
  document.body.appendChild(ghost);

  card.classList.add("drag-source");
  document.body.classList.add("sedang-drag-pekerja");
  geserPekerjaState = {
    idx,
    card,
    list,
    ghost,
    handle,
    pointerId: ev.pointerId,
    offsetX: ev.clientX - rect.left,
    offsetY: ev.clientY - rect.top,
  };
  try { handle.setPointerCapture(ev.pointerId); } catch (_) {}
  window.addEventListener("pointermove", geserPekerjaMove, { passive: false });
  window.addEventListener("pointerup", akhiriGeserPekerja);
  window.addEventListener("pointercancel", batalGeserPekerja);
}

function geserPekerjaMove(ev) {
  const st = geserPekerjaState;
  if (!st || ev.pointerId !== st.pointerId) return;
  ev.preventDefault();

  const x = ev.clientX - st.offsetX;
  const y = ev.clientY - st.offsetY;
  st.ghost.style.transform = `translate3d(${x}px, ${y}px, 0)`;

  // Auto-scroll saat kartu digeser dekat tepi atas/bawah layar.
  const tepi = 84;
  if (ev.clientY > window.innerHeight - tepi) {
    window.scrollBy(0, 16);
  } else if (ev.clientY < tepi) {
    window.scrollBy(0, -16);
  }

  const cards = [...st.list.querySelectorAll(".worker-item")];
  let target = null;
  let before = true;
  for (const card of cards) {
    if (card === st.card) continue;
    const r = card.getBoundingClientRect();
    if (r.height === 0) continue;
    if (ev.clientY < r.top + r.height / 2) {
      target = card;
      before = true;
      break;
    }
    if (ev.clientY <= r.bottom) {
      target = card;
      before = false;
      break;
    }
  }

  if (target) {
    const ref = before ? target : target.nextElementSibling;
    if (ref !== st.card && st.card.nextElementSibling !== ref && st.card !== ref) {
      st.list.insertBefore(st.card, ref);
    }
  } else if (ev.clientY > window.innerHeight - tepi) {
    st.list.appendChild(st.card);
  }
}

function akhiriGeserPekerja(ev) {
  const st = geserPekerjaState;
  if (!st) return;
  if (ev && ev.pointerId !== undefined && ev.pointerId !== st.pointerId) return;
  window.removeEventListener("pointermove", geserPekerjaMove);
  window.removeEventListener("pointerup", akhiriGeserPekerja);
  window.removeEventListener("pointercancel", batalGeserPekerja);
  try { st.handle.releasePointerCapture(st.pointerId); } catch (_) {}

  const cards = [...st.list.querySelectorAll(".worker-item")];
  const urutanLama = cards
    .map((card) => Number(card.dataset.idx))
    .filter((i) => Number.isInteger(i) && i >= 0 && i < pekerjaTampil.length);
  let idxBaru = -1;
  if (urutanLama.length === pekerjaTampil.length) {
    idxBaru = urutanLama.indexOf(st.idx);
    pekerjaTampil = urutanLama.map((i) => pekerjaTampil[i]);
    simpanUrutanPekerjaTersimpan();
  }

  st.ghost.remove();
  st.card.classList.remove("drag-source");
  document.body.classList.remove("sedang-drag-pekerja");
  geserPekerjaState = null;
  renderDaftarPekerja();

  if (idxBaru >= 0) {
    requestAnimationFrame(() => {
      const cardBaru = document.querySelector(`#workerList .worker-item[data-idx="${idxBaru}"]`);
      cardBaru?.animate([
        { transform: "scale(1.02)", boxShadow: "0 16px 32px rgba(29, 78, 216, 0.22)" },
        { transform: "scale(0.99)", boxShadow: "0 8px 18px rgba(29, 78, 216, 0.12)" },
        { transform: "scale(1)", boxShadow: "0 0 0 rgba(29, 78, 216, 0)" },
      ], { duration: 380, easing: "cubic-bezier(0.34, 1.56, 0.64, 1)" });
    });
  }
}

function batalGeserPekerja() {
  const st = geserPekerjaState;
  if (!st) return;
  window.removeEventListener("pointermove", geserPekerjaMove);
  window.removeEventListener("pointerup", akhiriGeserPekerja);
  window.removeEventListener("pointercancel", batalGeserPekerja);
  st.ghost?.remove();
  st.card.classList.remove("drag-source");
  document.body.classList.remove("sedang-drag-pekerja");
  geserPekerjaState = null;
  renderDaftarPekerja();
}

function onMandorChange() {
  resetFoto();
  const proyek = $('selectProyek').value, mandor = $('selectMandor').value;
  pekerjaTampil = terapkanUrutanPekerjaTersimpan(
    semuaPekerja
      .filter(p => (abaikanProyek() || p.proyek_default === proyek) && p.nama_mandor === mandor && cocokFilterBidang(p))
      .sort(sortPekerja)
  );
  if ($('inputCariPekerja')) $('inputCariPekerja').value = "";

  // Warning jika mandor ini sudah diabsen/dikoreksi pihak lain.
  // Teks dibedakan: pelaksana melihat nama penginput, admin melihat koreksi.
  const key = `${mandor}___${proyek}`;
  const opLain = operatorPerMandor[key];
  const operatorSaya = $('inputOperator').value.trim();
  const warningEl = $('warningOperatorLain');
  if (opLain && opLain !== operatorSaya && opLain !== "-") {
    if (warningEl) {
      warningEl.textContent = isAdmin
        ? `Peringatan: grup ini sudah dikoreksi oleh "${opLain}". Kirim ulang akan menimpa koreksi tersebut.`
        : `Peringatan: grup ini sudah diinput oleh "${opLain}". Jika Anda kirim ulang, data sebelumnya akan tertimpa.`;
      warningEl.style.display = 'block';
    }
  } else {
    if (warningEl) warningEl.style.display = 'none';
  }

  pulihkanDraft();
  paksaAturanMakan();
  tampilkanNotifZona();
  renderDaftarPekerja();
}

// Zona luar kota (3-6) untuk tim ME/Workshop: uang makan lembur diganti
// Insentif Harian (Master_Zona Zona 3-6: Uang_Makan_Lembur Rp0, Insentif > 0).
function zonaLuarDariPekerja() {
  const proyek = $('selectProyek').value;
  const info = daftarProyek.find(p => p.nama_proyek === proyek);
  return info && info.zona_kerja && /Zona\s*[3-6]\b/i.test(info.zona_kerja);
}

function bidangPekerjaIniME(p) {
  const b = p.bidang || "Sipil";
  return b === "ME" || b === "Workshop";
}

// Khusus Mandor Sukarmin: pekerja (bukan mandor itu sendiri) tidak dapat uang makan.
const MANDOR_TANPA_MAKAN_PEKERJA = "mandor sukarmin";
function namaMandorPekerja(p) {
  const dariPekerja = String((p && p.nama_mandor) || "").trim();
  if (dariPekerja) return dariPekerja;
  const sel = $('selectMandor');
  return sel ? String(sel.value || "").trim() : "";
}
function pekerjaIniMandor(p) {
  return /^mandor\b/i.test(String((p && p.keahlian) || "").trim());
}
function blokirMakanKarenaMandorSukarmin(p) {
  const nama = namaMandorPekerja(p).toLowerCase();
  return nama.startsWith(MANDOR_TANPA_MAKAN_PEKERJA) && !pekerjaIniMandor(p);
}
function aturanMakanAktif(p, jam) {
  if (blokirMakanKarenaMandorSukarmin(p)) return false;
  if (zonaLuarDariPekerja() && bidangPekerjaIniME(p)) return false;
  return Number(jam) >= 7;
}
function quick7Aktif(p) {
  if (blokirMakanKarenaMandorSukarmin(p)) return p.jam_lembur === 7;
  return p.jam_lembur === 7 && p.uang_makan === 1;
}
function labelQuick7(p) {
  if (blokirMakanKarenaMandorSukarmin(p)) {
    return quick7Aktif(p) ? 'Lembur 7 Jam (aktif)' : 'Lembur 7 Jam';
  }
  return quick7Aktif(p) ? 'Lembur 7 Jam + Makan (aktif)' : 'Lembur 7 Jam + Makan';
}
function labelTombolMakan(p) {
  if (blokirMakanKarenaMandorSukarmin(p)) return 'Uang Makan Tidak Berlaku (Mandor Sukarmin)';
  return p.uang_makan === 1
    ? '<i class="bi bi-check-lg"></i> Dapat Uang Makan (Lembur 7 Jam)'
    : '+ Centang Uang Makan (Lembur 7 Jam)';
}

// Batas aman input lembur: angka valid 0..17, selain itu dianggap 0.
function angkaJam(v) {
  const n = Number(v);
  return Number.isFinite(n) ? Math.min(17, Math.max(0, n)) : 0;
}

// Uang makan hanya untuk lembur >=7 jam; yang sudah terlanjur aktif tetap
// bisa dimatikan. ME/WS di zona luar kota memakai Insentif Harian.
function bolehTombolMakan(p) {
  if (p.status_hadir === 0) return false;
  if (blokirMakanKarenaMandorSukarmin(p)) return false;
  if (zonaLuarDariPekerja() && bidangPekerjaIniME(p)) return false;
  return p.jam_lembur >= 7 || p.uang_makan === 1;
}

function perbaruiTombolMakan(card, p) {
  const btn = card ? card.querySelector('.meal-btn') : null;
  if (!btn) return;
  btn.className = `meal-btn ${p.uang_makan === 1 ? 'active-meal' : ''}`;
  btn.innerHTML = labelTombolMakan(p);
  btn.disabled = !bolehTombolMakan(p);
  btn.setAttribute('aria-pressed', p.uang_makan === 1 ? 'true' : 'false');
}

function tampilkanNotifZona() {
  const el = $('notifZonaLuar');
  if (!el) return;
  const pesan = [];
  if (zonaLuarDariPekerja() && pekerjaTampil.some(bidangPekerjaIniME)) {
    pesan.push("Zona Luar Kota \u2014 Uang makan lembur diganti Insentif Harian otomatis.");
  }
  if (pekerjaTampil.some(blokirMakanKarenaMandorSukarmin)) {
    pesan.push("Mandor Sukarmin \u2014 Uang makan tidak berlaku untuk pekerja.");
  }
  el.textContent = pesan.join(" ");
  el.style.display = pesan.length ? "block" : "none";
}

// Paksa uang makan mati untuk ME/WS zona 3-6 dan pekerja Mandor Sukarmin.
function paksaAturanMakan() {
  pekerjaTampil.forEach(p => {
    if (blokirMakanKarenaMandorSukarmin(p)) p.uang_makan = 0;
    else if (zonaLuarDariPekerja() && bidangPekerjaIniME(p)) p.uang_makan = 0;
  });
}

// Helper: Cek apakah pekerja memiliki perubahan data dibanding data awal hari ini
function cekStatusPerubahan(p) {
  if (!p.sudah_absen) return "baru";
  const changed = (
    p.status_hadir !== p._orig_status ||
    p.jam_lembur !== p._orig_lembur ||
    p.uang_makan !== p._orig_makan ||
    (p.catatan || "").trim() !== (p._orig_catatan || "").trim()
  );
  return changed ? "ubah" : "tetap";
}

function isWorkerChanged(p) {
  return cekStatusPerubahan(p) !== "tetap";
}

function updateBadgeKartu(i) {
  const p = pekerjaTampil[i];
  const card = document.querySelector(`.worker-item[data-idx="${i}"]`);
  if (!card) return;
  const st = cekStatusPerubahan(p);
  const badge = card.querySelector('.badge-status');
  if (badge) {
    if (st === "baru") {
      badge.className = "badge-status badge-pending";
      badge.innerHTML = "Belum Absen";
      card.className = "worker-item";
    } else if (st === "ubah") {
      badge.className = "badge-status badge-modified";
      badge.innerHTML = `<i class="bi bi-pencil"></i> Ada Perubahan`;
      card.className = "worker-item is-modified";
    } else {
      badge.className = "badge-status badge-done";
      badge.innerHTML = `<i class="bi bi-check-lg"></i> Sudah Absen`;
      card.className = "worker-item is-done";
    }
  }
  // Ringkasan panel lembur ikut diperbarui
  const ringkas = card.querySelector('.lembur-ringkas');
  if (ringkas) {
    ringkas.textContent = p.jam_lembur > 0
      ? `Lembur ${p.jam_lembur} jam${p.uang_makan ? ' + makan' : ''}${p.catatan ? ' · ada catatan' : ''}`
      : (p.catatan ? `Catatan: ${p.catatan}` : "Lembur & catatan");
  }
  perbaruiTombolKirim();
}

// Tombol Kirim nonaktif kalau tidak ada yang perlu dikirim
function perbaruiTombolKirim() {
  const btn = $('btnKirim');
  if (!btn) return;
  const ada = pekerjaTampil.some(isWorkerChanged);
  btn.disabled = !ada;
  btn.textContent = ada ? "Kirim Absensi Grup Ini" : "Semua Pekerja Sudah Diabsen";
}

// 3. Render Daftar Pekerja dengan Indikator Status Absen
function renderDaftarPekerja() {
  const list = $('workerList');
  $('jumlahPekerja').textContent = pekerjaTampil.length;

  if (!pekerjaTampil.length) {
    list.innerHTML = `<p style="color:var(--muted); text-align:center;">Belum ada pekerja di grup ini. Klik <b>+ Pekerja Baru</b>.</p>`;
    perbaruiTombolKirim();
    return;
  }

  list.innerHTML = pekerjaTampil.map((p, i) => {
    const st = cekStatusPerubahan(p);
    let badgeClass = "badge-done", badgeText = `<i class="bi bi-check-lg"></i> Sudah Absen`, itemClass = "is-done";
    if (st === "baru") {
      badgeClass = "badge-pending"; badgeText = "Belum Absen"; itemClass = "";
    } else if (st === "ubah") {
      badgeClass = "badge-modified"; badgeText = `<i class="bi bi-pencil"></i> Ada Perubahan`; itemClass = "is-modified";
    }

    // Ringkasan lembur untuk judul panel yang bisa dibuka-tutup
    const ringkas = p.jam_lembur > 0
      ? `Lembur ${p.jam_lembur} jam${p.uang_makan ? ' + makan' : ''}${p.catatan ? ' &middot; ada catatan' : ''}`
      : (p.catatan ? `Catatan: ${esc(p.catatan)}` : "Lembur & catatan");

    // Animasi stagger halus maksimal untuk 15 kartu pertama agar performa tetap 60fps
    const delay = Math.min(i * 0.03, 0.45);
    return `
    <div class="worker-item ${itemClass}" data-idx="${i}" style="animation-delay: ${delay}s;">
      <div class="worker-head">
        ${isAdmin ? `<button type="button" class="drag-handle" data-idx="${i}" aria-label="Geser urutan ${esc(p.nama_pekerja)}" title="Geser urutan"
          onpointerdown="mulaiGeserPekerja(event, ${i})"
          onkeydown="if(event.key==='ArrowUp'){event.preventDefault();pindahPekerjaPadaUrutan(${i},-1)}else if(event.key==='ArrowDown'){event.preventDefault();pindahPekerjaPadaUrutan(${i},1)}">
          <i class="bi bi-grip-vertical" aria-hidden="true"></i>
        </button>` : ''}
        <div class="flex-between worker-head-main">
          <div>
            <span class="worker-name">${esc(p.nama_pekerja)}</span>
            <span class="worker-role">${esc(p.keahlian)}</span>
          </div>
          <span class="badge-status ${badgeClass}">${badgeText}</span>
        </div>
      </div>
      <div class="status-group">
        <button type="button" class="status-btn ${p.status_hadir === 1 ? 'active-full' : ''}" onclick="setStatus(${i}, 1, this)" aria-pressed="${p.status_hadir === 1}">Full (1)</button>
        <button type="button" class="status-btn ${p.status_hadir === 0.5 ? 'active-half' : ''}" onclick="setStatus(${i}, 0.5, this)" aria-pressed="${p.status_hadir === 0.5}">1/2 Hari</button>
        <button type="button" class="status-btn ${p.status_hadir === 0 ? 'active-absent' : ''}" onclick="setStatus(${i}, 0, this)" aria-pressed="${p.status_hadir === 0}">Absen (0)</button>
      </div>

      <!-- Shortcut: sekali tekan langsung lembur 7 jam + uang makan -->
      <button type="button" class="quick7-btn ${quick7Aktif(p) ? 'active-quick7' : ''}"
        onclick="toggleLembur7(${i}, this)" ${p.status_hadir === 0 ? 'disabled' : ''} aria-pressed="${quick7Aktif(p)}">
        ${labelQuick7(p)}
      </button>

      <!-- Panel Lembur & Catatan — diciutkan agar kartu ringkas -->
      <details class="lembur-wrapper"${(p.jam_lembur > 0 || p.uang_makan === 1 || p.catatan) ? " open" : ""}>
        <summary class="lembur-summary">
          <span class="lembur-ringkas">${ringkas}</span>
          <i class="bi bi-chevron-down lembur-chev"></i>
        </summary>
        <div class="lembur-body">
          <button type="button" class="meal-btn ${p.uang_makan === 1 ? 'active-meal' : ''}" onclick="toggleMakan(${i}, this)" ${bolehTombolMakan(p) ? '' : 'disabled'} aria-pressed="${p.uang_makan === 1}">
            ${labelTombolMakan(p)}
          </button>
          <div class="lembur-header">
            <span class="lembur-label">Jam Lembur:</span>
            <div class="lembur-quick-btns">
              <button type="button" class="btn-lembur ${p.jam_lembur === 1 ? 'active' : ''}" data-jam="1" onclick="setLembur(${i}, 1)">1</button>
              <button type="button" class="btn-lembur ${p.jam_lembur === 2 ? 'active' : ''}" data-jam="2" onclick="setLembur(${i}, 2)">2</button>
              <button type="button" class="btn-lembur ${p.jam_lembur === 3 ? 'active' : ''}" data-jam="3" onclick="setLembur(${i}, 3)">3</button>
              <button type="button" class="btn-lembur ${p.jam_lembur === 4 ? 'active' : ''}" data-jam="4" onclick="setLembur(${i}, 4)">4</button>
              <button type="button" class="btn-lembur ${p.jam_lembur === 5 ? 'active' : ''}" data-jam="5" onclick="setLembur(${i}, 5)">5</button>
              <button type="button" class="btn-lembur ${p.jam_lembur === 6 ? 'active' : ''}" data-jam="6" onclick="setLembur(${i}, 6)">6</button>
              <button type="button" class="btn-lembur ${p.jam_lembur === 7 ? 'active' : ''}" data-jam="7" onclick="setLembur(${i}, 7)">7</button>
              <button type="button" class="btn-lembur btn-reset ${p.jam_lembur === 0 ? 'active' : ''}" data-jam="0" onclick="setLembur(${i}, 0)" aria-label="Nol kan lembur"><i class="bi bi-x-lg"></i></button>
            </div>
          </div>
          <div class="extra-inputs">
            <input type="number" class="input-lembur" min="0" max="17" step="0.5" placeholder="Jam" value="${p.jam_lembur || ''}" oninput="onInputLembur(${i}, this.value)" aria-label="Jam lembur">
            <input type="text" placeholder="Catatan singkat (opsional)" value="${esc(p.catatan)}" oninput="onInputCatatan(${i}, this.value)" aria-label="Catatan singkat">
          </div>
        </div>
      </details>
    </div>
  `;
  }).join('');
  perbaruiTombolKirim();
}

// Shortcut per pekerja: sekali tekan = lembur 7 jam + uang makan, tekan lagi = reset
function toggleLembur7(i, btn) {
  const p = pekerjaTampil[i];
  if (p.status_hadir === 0) return notif("Pekerja ini berstatus Absen. Ubah status hadir dahulu.", false);

  const aktif = quick7Aktif(p);
  const card = document.querySelector(`.worker-item[data-idx="${i}"]`);
  const panel = card ? card.querySelector('.lembur-wrapper') : null;
  const sebelumnyaTerbuka = panel ? panel.open : false;

  setLembur(i, aktif ? 0 : 7);

  // Jangan buka panel — tetap seperti sebelum diklik
  if (panel) panel.open = sebelumnyaTerbuka;

  if (btn) {
    const nyala = quick7Aktif(p);
    btn.className = `quick7-btn ${nyala ? 'active-quick7' : ''}`;
    btn.textContent = labelQuick7(p);
    btn.setAttribute('aria-pressed', nyala ? 'true' : 'false');
  }
}

// Tombol Cepat Jam Lembur
function setLembur(i, jam) {
  const p = pekerjaTampil[i];
  if (p.status_hadir === 0) return;
  p.jam_lembur = angkaJam(jam);

  // Otomatis aktifkan uang makan HANYA jika lembur 7 jam ke atas.
  // Pengecualian ME/WS di proyek Zona 3-6: makan lembur diganti Insentif Harian.
  p.uang_makan = aturanMakanAktif(p, p.jam_lembur) ? 1 : 0;

  const card = document.querySelector(`.worker-item[data-idx="${i}"]`);
  if (card) {
    const numInput = card.querySelector('.input-lembur');
    if (numInput) numInput.value = p.jam_lembur > 0 ? p.jam_lembur : '';

    perbaruiTombolMakan(card, p);

    card.querySelectorAll('.btn-lembur').forEach(btn => {
      const bJam = Number(btn.getAttribute('data-jam'));
      if (bJam === p.jam_lembur) btn.classList.add('active');
      else btn.classList.remove('active');
    });

    const panel = card.querySelector('.lembur-wrapper');
    if (panel) panel.open = true;

    sinkronQuick7(i, card);
  }

  updateBadgeKartu(i);
  simpanDraft();
}

function onInputLembur(i, val) {
  const p = pekerjaTampil[i];
  const card = document.querySelector(`.worker-item[data-idx="${i}"]`);
  const numInput = card ? card.querySelector('.input-lembur') : null;

  if (p.status_hadir === 0) {
    p.jam_lembur = 0;
    p.uang_makan = 0;
    if (numInput) numInput.value = "";
    updateBadgeKartu(i);
    return;
  }

  p.jam_lembur = angkaJam(val);
  if (numInput && val !== "" && Number(val) !== p.jam_lembur) numInput.value = p.jam_lembur;

  // Otomatis aktifkan uang makan HANYA jika lembur 7 jam ke atas.
  // Pengecualian ME/WS di proyek Zona 3-6: makan lembur diganti Insentif Harian.
  p.uang_makan = aturanMakanAktif(p, p.jam_lembur) ? 1 : 0;

  if (card) {
    perbaruiTombolMakan(card, p);

    card.querySelectorAll('.btn-lembur').forEach(btn => {
      const bJam = Number(btn.getAttribute('data-jam'));
      if (bJam === p.jam_lembur) btn.classList.add('active');
      else btn.classList.remove('active');
    });

    sinkronQuick7(i, card);
  }

  updateBadgeKartu(i);
  simpanDraft();
}

// Opsi Aksi Cepat: Isi Semua Pekerja Hadir Lembur 7 Jam + Uang Makan / Reset
function setSemuaLembur(jam) {
  if (!pekerjaTampil.length) return notif("Tidak ada pekerja di grup ini.", false);

  const targetJam = angkaJam(jam);
  let count = 0;

  pekerjaTampil.forEach(p => {
    // Lewati pekerja berstatus Absen jika set lembur
    if (targetJam > 0 && p.status_hadir === 0) return;
    p.jam_lembur = targetJam;
    p.uang_makan = aturanMakanAktif(p, targetJam) ? 1 : 0;
    count++;
  });

  if (targetJam > 0 && count === 0) {
    return notif("Semua pekerja di grup ini berstatus Absen. Ubah status hadir terlebih dahulu.", false);
  }

  simpanDraft();
  renderDaftarPekerja();
  const searchVal = $('inputCariPekerja')?.value;
  if (searchVal) {
    filterPekerja(searchVal);
  }
}

// Shortcut scroll ke area foto & tombol kirim
function scrollToFoto() {
  const el = $('cardFoto') || $('btnKirim');
  if (el) {
    el.scrollIntoView({ behavior: 'smooth' });
  }
}

// Pencarian Cepat Pekerja
function clearCariPekerja() {
  const el = $('inputCariPekerja');
  if (!el) return;
  el.value = "";
  filterPekerja("");
  el.focus();
}

function filterPekerja(keyword) {
  const q = String(keyword || "").toLowerCase().trim();
  const cards = document.querySelectorAll('.worker-item');
  let matchCount = 0;

  cards.forEach(card => {
    const idx = parseInt(card.getAttribute('data-idx'), 10);
    const p = pekerjaTampil[idx];
    if (!p) return;
    const match = !q || (p.nama_pekerja && p.nama_pekerja.toLowerCase().includes(q)) || (p.keahlian && p.keahlian.toLowerCase().includes(q));
    card.style.display = match ? 'block' : 'none';
    if (match) matchCount++;
  });

  $('jumlahPekerja').textContent = q ? `${matchCount} dari ${pekerjaTampil.length}` : pekerjaTampil.length;
}

// Update Status & Meal Tanpa Re-render Total
function setStatus(i, val, btn) {
  const p = pekerjaTampil[i];
  p.status_hadir = val;
  if (val === 0) { p.uang_makan = 0; p.jam_lembur = 0; }

  const card = btn.closest('.worker-item');
  card.querySelectorAll('.status-btn').forEach(b => {
    b.className = 'status-btn';
    b.setAttribute('aria-pressed', 'false');
  });
  btn.className = `status-btn ${val === 1 ? 'active-full' : val === 0.5 ? 'active-half' : 'active-absent'}`;
  btn.setAttribute('aria-pressed', 'true');

  perbaruiTombolMakan(card, p);

  if (val === 0) {
    const numInput = card.querySelector('.input-lembur');
    if (numInput) numInput.value = '';
    card.querySelectorAll('.btn-lembur').forEach(b => {
      if (b.getAttribute('data-jam') === '0') b.classList.add('active');
      else b.classList.remove('active');
    });
  }

  sinkronQuick7(i, card);
  updateBadgeKartu(i);
  simpanDraft();
}

// Samakan tampilan tombol shortcut lembur 7 jam dengan state pekerja
function sinkronQuick7(i, card) {
  const p = pekerjaTampil[i];
  const btn = (card || document.querySelector(`.worker-item[data-idx="${i}"]`))?.querySelector('.quick7-btn');
  if (!btn) return;
  const nyala = quick7Aktif(p);
  btn.disabled = p.status_hadir === 0;
  btn.className = `quick7-btn ${nyala ? 'active-quick7' : ''}`;
  btn.textContent = labelQuick7(p);
  btn.setAttribute('aria-pressed', nyala ? 'true' : 'false');
}

function toggleMakan(i, btn) {
  const p = pekerjaTampil[i];
  if (p.status_hadir === 0) return;
  if (blokirMakanKarenaMandorSukarmin(p)) {
    p.uang_makan = 0;
    perbaruiTombolMakan(btn && btn.closest ? btn.closest('.worker-item') : null, p);
    sinkronQuick7(i);
    updateBadgeKartu(i);
    return notif("Uang makan tidak berlaku untuk pekerja Mandor Sukarmin.", false);
  }
  if (zonaLuarDariPekerja() && bidangPekerjaIniME(p)) {
    p.uang_makan = 0;
    return notif("Zona Luar Kota \u2014 Uang makan lembur diganti Insentif Harian otomatis.", false);
  }
  // Uang makan mengikuti syarat lembur 7 jam: belum 7 jam tidak bisa dinyalakan
  // (yang sudah aktif tetap bisa dimatikan).
  if (p.uang_makan !== 1 && p.jam_lembur < 7) {
    return notif("Uang makan otomatis menyala saat lembur 7 jam.", false);
  }
  p.uang_makan = p.uang_makan === 1 ? 0 : 1;
  perbaruiTombolMakan(btn.closest('.worker-item'), p);
  sinkronQuick7(i);
  updateBadgeKartu(i);
  simpanDraft();
}

// Catatan diketik: simpan + autosave draft + sinkron judul panel
function onInputCatatan(i, val) {
  const p = pekerjaTampil[i];
  if (!p) return;
  p.catatan = val;
  simpanDraft();
  updateBadgeKartu(i);
}

