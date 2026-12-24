// app-kirim.js - Foto, GPS, kirim absensi, modal tambah
// 4. Kompresi Foto (kamera atau galeri)
function simpanFoto(dataUrl) {
  $('infoFoto').textContent = "Memproses foto...";
  const img = new Image();
  img.onerror = () => {
    resetFoto();
    notif("Foto gagal diproses. Coba ambil atau pilih foto lain.", false);
  };
  img.onload = () => {
    const c = document.createElement('canvas'), maxW = 1024;
    let w = img.width, h = img.height;
    if (w > maxW) { h = Math.round((h * maxW) / w); w = maxW; }
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);

    fotoBase64 = c.toDataURL('image/jpeg', 0.7);

    $('previewFoto').src = fotoBase64;
    $('previewFoto').style.display = 'block';
    $('infoFoto').textContent = `Foto siap dikirim (${Math.round((fotoBase64.length * 3) / 4 / 1024)} KB).`;
  };
  img.src = dataUrl;
}

function prosesFoto(e) {
  const file = e.target.files && e.target.files[0];
  if (!file) return;
  if (!/^image\//.test(file.type || "")) {
    e.target.value = "";
    return notif("File harus berupa gambar (JPG/PNG).", false);
  }
  const r = new FileReader();
  r.onload = ev => simpanFoto(ev.target.result);
  r.readAsDataURL(file);
}

// Kamera langsung: HP pakai kamera native, laptop pakai webcam (getUserMedia)
let streamKamera = null;

function bukaKamera() {
  // HP: biarkan kamera native (capture) yang buka. Laptop/desktop: webcam via getUserMedia.
  const ponsel = /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
  if (ponsel || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    return $('inputFoto').click();
  }
  navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
    .then(s => {
      streamKamera = s;
      const v = $('videoKamera');
      v.srcObject = s;
      $('modalKamera').showModal();
    })
    .catch(err => {
      notif(`Kamera tidak bisa diakses (${err.name || 'izin ditolak'}). Gunakan tombol Pilih dari Galeri.`, false);
    });
}

function stopStreamKamera() {
  if (streamKamera) {
    streamKamera.getTracks().forEach(t => t.stop());
    streamKamera = null;
  }
  const v = $('videoKamera');
  if (v) v.srcObject = null;
}

function tutupKamera() {
  stopStreamKamera();
  $('modalKamera').close();
}

function jepretKamera() {
  const v = $('videoKamera');
  // readyState >= 2 (HAVE_CURRENT_DATA) → frame sudah benar-benar tergambar, bukan hitam
  if (!v || !v.videoWidth) return notif("Kamera belum siap. Tunggu sebentar lalu coba lagi.", false);
  if (v.readyState < 2) return notif("Kamera belum menampilkan gambar. Tunggu sebentar lalu coba lagi.", false);
  const c = document.createElement('canvas');
  c.width = v.videoWidth; c.height = v.videoHeight;
  c.getContext('2d').drawImage(v, 0, 0);
  const dataUrl = c.toDataURL('image/jpeg', 0.95);
  tutupKamera();
  simpanFoto(dataUrl);
}

let gpsCache = null;

function getGPS() {
  if (gpsCache && Date.now() - gpsCache.waktu < 300000) {
    return Promise.resolve(gpsCache.nilai);
  }
  return new Promise(res => {
    if (!navigator.geolocation) return res("GPS tidak didukung");
    navigator.geolocation.getCurrentPosition(
      p => {
        const nilai = `${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`;
        gpsCache = { nilai, waktu: Date.now() };
        res(nilai);
      },
      () => res(gpsCache ? gpsCache.nilai : "GPS gagal/tidak diizinkan"),
      { enableHighAccuracy: false, timeout: 3500, maximumAge: 60000 }
    );
  });
}

// 5. Tampilkan Konfirmasi Sebelum Kirim (Hanya Kirim Data Baru atau yang Berubah)
async function kirimAbsensi() {
  $('alertBox').style.display = 'none';
  const mandor = $('selectMandor').value;
  if (!mandor) return notif("Pilih atau tambahkan Mandor terlebih dahulu.", false);
  if (!pekerjaTampil.length) return notif("Tidak ada pekerja di grup ini.", false);

  const pekerjaDikirim = pekerjaTampil.filter(isWorkerChanged);
  if (!pekerjaDikirim.length) {
    return notif("Semua pekerja di grup ini sudah diabsen dan tidak ada data yang diubah.", true);
  }

  // Foto hanya wajib jika BUKAN admin dan ada pekerja yang BELUM pernah diabsen hari ini
  const userIsAdmin = Boolean(isAdmin);
  const adaPekerjaBaru = pekerjaDikirim.some(p => !p.sudah_absen);
  if (!userIsAdmin && adaPekerjaBaru && !fotoBase64) return notif("Ambil foto kelompok pekerja terlebih dahulu.", false);

  // Hitung ringkasan khusus pekerja yang dikirim
  const jumlahBaru = pekerjaDikirim.filter(p => !p.sudah_absen).length;
  const jumlahKoreksi = pekerjaDikirim.filter(p => p.sudah_absen).length;
  const jumlahFull = pekerjaDikirim.filter(p => p.status_hadir === 1).length;
  const jumlahSetengah = pekerjaDikirim.filter(p => p.status_hadir === 0.5).length;
  const jumlahAbsen = pekerjaDikirim.filter(p => p.status_hadir === 0).length;
  const totalLembur = pekerjaDikirim.reduce((s, p) => s + (Number(p.jam_lembur) || 0), 0); // Number(NaN)||0=0
  const jumlahMakan = pekerjaDikirim.filter(p => p.uang_makan === 1).length;

  $('konfirmasiRingkasan').innerHTML = `
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Proyek</span><strong>${esc($('selectProyek').value)}</strong></div>
      <div class="konfirmasi-row"><span>Mandor</span><strong>${esc(mandor)}</strong></div>
      <div class="konfirmasi-row"><span>Pekerja yang Dikirim</span><strong>${pekerjaDikirim.length} orang</strong></div>
      ${jumlahBaru > 0 ? `<div class="konfirmasi-row"><span>• Pekerja Baru (Belum Absen)</span><strong style="color:var(--primary);">${jumlahBaru} orang</strong></div>` : ''}
      ${jumlahKoreksi > 0 ? `<div class="konfirmasi-row"><span>• Koreksi/Perubahan Data</span><strong style="color:#d97706;">${jumlahKoreksi} orang</strong></div>` : ''}
    </div>
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Full (1 hari)</span><span class="badge-full">${jumlahFull} orang</span></div>
      <div class="konfirmasi-row"><span>Setengah Hari</span><span class="badge-half">${jumlahSetengah} orang</span></div>
      <div class="konfirmasi-row"><span>Tidak Hadir</span><span class="badge-absen">${jumlahAbsen} orang</span></div>
      <div class="konfirmasi-row"><span>Total Lembur</span><span>${totalLembur > 0 ? totalLembur + ' jam' : '-'}</span></div>
      <div class="konfirmasi-row"><span>Dapat Uang Makan</span><span>${jumlahMakan > 0 ? jumlahMakan + ' orang' : '-'}</span></div>
    </div>
  `;
  $('modalKonfirmasi').showModal();
}

// 5b. Proses Kirim Setelah Dikonfirmasi
async function kirimAbsensiProses() {
  $('modalKonfirmasi').close();
  const mandor = $('selectMandor').value;
  const pekerjaDikirim = pekerjaTampil.filter(isWorkerChanged);
  if (!pekerjaDikirim.length) return;

  const btn = $('btnKirim');
  btn.disabled = true; btn.textContent = "Mengirim absensi...";

  try {
    const gps = await getGPS();
    const res = await postApi("kirim_absensi", {
      nama_proyek: $('selectProyek').value,
      nama_mandor: mandor,
      nama_operator: $('inputOperator').value.trim(),
      koordinat_gps: gps,
      foto_base64: fotoBase64,
      tanggal_absensi: getSelectedTanggal(),
      daftar_absensi: pekerjaDikirim
    });

    if (res.status === "success") {
      // Pesan sukses + ajakan verifikasi + tombol muat ulang dari server
      const ringkas = res.message || "Absensi berhasil disimpan.";
      notif(`${ringkas} Tekan "Muat Ulang dari Server" di bawah daftar pekerja untuk memastikan data sudah masuk.`, true);
      fotoBase64 = "";
      $('previewFoto').style.display = 'none';
      $('infoFoto').textContent = "";

      // Tandai seluruh pekerja yang dikirim sebagai "Sudah Absen" & catat baseline
      pekerjaDikirim.forEach(p => {
        p.sudah_absen = true;
        p._orig_status = p.status_hadir;
        p._orig_lembur = p.jam_lembur;
        p._orig_makan = p.uang_makan;
        p._orig_catatan = p.catatan;
      });
      hapusDraftGrup();
      renderDaftarPekerja();
    } else {
      notif(res.message || "Gagal menyimpan absensi.", false);
    }
  } catch (err) {
    console.error("Gagal kirim absensi:", err);
    notif(`Pengiriman gagal (${err.message || 'gangguan sinyal'}). Coba tekan Kirim kembali.`, false);
  } finally {
    perbaruiTombolKirim();
  }
}

// Muat ulang data absensi dari server untuk memverifikasi hasil kirim
async function muatUlangDariServer() {
  const btn = $('btnMuatUlang');
  btn.disabled = true;
  btn.innerHTML = `<i class="bi bi-arrow-clockwise"></i> Memuat...`;

  try {
    const tgl = getSelectedTanggal();
    const data = await muatData({ tanggal: tgl });
    if (data.status !== "success") {
      if (/sesi/i.test(data.message || "")) {
        gagalSesiLoading();
        return;
      }
      notif("Gagal memuat data dari server.", false);
      return;
    }

    terapkanDataAbsensi(data);

    const curMandor = $('selectMandor').value;
    onProyekChange(curMandor);

    const sesudah = pekerjaTampil.filter(p => p.sudah_absen).length;
    const jumlah = pekerjaTampil.length;
    notif(
      sesudah > 0
        ? `Verifikasi OK: ${sesudah} dari ${jumlah} pekerja grup ini tercatat sudah absen di server.`
        : `Server melaporkan belum ada pekerja grup ini yang tercatat absen hari ini.`,
      sesudah > 0
    );
  } catch (err) {
    notif(`Gagal memuat ulang: ${err.message || "gangguan sinyal"}.`, false);
  } finally {
    btn.disabled = false;
    btn.innerHTML = `<i class="bi bi-arrow-clockwise"></i> Muat Ulang dari Server`;
  }
}

// Keahlian/Jabatan per bidang. Sipil pakai daftar lama, ME cukup 3.
const KEAHLIAN_BIDANG = {
  Sipil: ["Kepala Tukang", "Tukang Batu", "Tukang Besi", "Tukang Kayu", "Tukang Plafon", "Tukang Cat", "Kenek", "Mandor"],
  ME: ["Mandor", "Kepala Tukang", "Tukang", "Kenek"],
  Workshop: ["Mandor", "Kepala Tukang", "Tukang", "Kenek"]
};

function isiSelectKeahlian(bidang) {
  const sel = $('selectKeahlian');
  if (!sel) return;
  const daftar = KEAHLIAN_BIDANG[bidang] || KEAHLIAN_BIDANG.Sipil;
  const nilaiLama = sel.value;
  sel.innerHTML = daftar.map(k => `<option value="${esc(k)}">${esc(k)}</option>`).join('');
  // Jangan jatuh ke "Mandor"/"Kepala Tukang" saat bidang berganti.
  const cadangan = daftar.find(k => /^Tukang /.test(k)) || daftar.find(k => k !== "Mandor") || daftar[0];
  sel.value = daftar.includes(nilaiLama) ? nilaiLama : cadangan;
}

// Daftar "Pekerja Sudah Terdaftar" hanya menampilkan pekerja yang namanya
// sama dengan isi kolom Nama. Bila ID sudah dipakai di proyek ini, opsi
// ditandai "baru:" agar didaftarkan sebagai baris baru (ID baru), bukan
// memakai ulang ID yang akan ditolak server.
function isiPekerjaLama(namaDicari) {
  const sel = $('selectPekerjaLama');
  if (!sel) return;
  const nama = namaPekerjaNormal(namaDicari || "");
  const proyek = $('selectProyek').value;
  const terpakai = new Set(
    semuaPekerja.filter(p => p.proyek_default === proyek).map(p => p.id_pekerja)
  );
  const unik = {};
  if (nama) semuaPekerja.forEach(p => {
    if (!p.id_pekerja) return;
    if (namaPekerjaNormal(p.nama_pekerja) !== nama) return;
    if (!unik[p.id_pekerja]) unik[p.id_pekerja] = p;
  });
  const daftar = Object.values(unik).sort((a, b) =>
    (a.nama_pekerja || '').localeCompare(b.nama_pekerja || '')
  );
  sel.innerHTML =
    '<option value="">— Orang baru —</option>' +
    daftar.map(p => {
      const sudahDiProyekIni = terpakai.has(p.id_pekerja);
      const nilai = sudahDiProyekIni ? `baru:${p.id_pekerja}` : p.id_pekerja;
      const lokasi = sudahDiProyekIni
        ? 'proyek ini (baris baru)'
        : `di ${esc(p.proyek_default)}`;
      return `<option value="${esc(nilai)}">${esc(p.nama_pekerja)} — ${esc(p.keahlian || '-')} — ${esc(p.bidang || 'Sipil')} ${lokasi}</option>`;
    }).join('');
}

// Pilih orang yang sudah terdaftar: ID dipakai ulang untuk proyek lain.
// Opsi "baru:<id>" dari proyek ini hanya mengisi nama; simpan sebagai baris baru.
function pakaiPekerjaLama(pilihan) {
  const nilai = String(pilihan || "");
  const modeBaru = nilai.startsWith("baru:");
  const id = modeBaru ? nilai.slice(5) : nilai;
  const p = semuaPekerja.find(x => x.id_pekerja === id);
  const inputNama = $('inputNamaBaru');
  const selBidang = $('selectBidang');
  if (!p) {
    inputNama.readOnly = false;
    cekNamaDuplikatPekerja();
    return;
  }
  inputNama.value = p.nama_pekerja;
  inputNama.readOnly = true;
  if (selBidang && p.bidang) selBidang.value = p.bidang;
  isiSelectKeahlian(selBidang ? selBidang.value : "Sipil");
  const selK = $('selectKeahlian');
  if (!modeBaru && selK && [...selK.options].some(o => o.value === p.keahlian)) {
    selK.value = p.keahlian;
  }
  cekNamaDuplikatPekerja();
}

function namaPekerjaNormal(s) {
  return String(s || "").trim().replace(/\s+/g, " ").toLowerCase();
}

// Peringatan bila nama yang diketik sudah dipakai pekerja lain (proyek lain
// atau proyek ini). Tidak memblokir: pengguna tetap bisa lanjut sebagai orang baru.
function cekNamaDuplikatPekerja() {
  const el = $('warningNamaDuplikat');
  const input = $('inputNamaBaru');
  if (!el || !input) return;
  const nama = namaPekerjaNormal(input.value);
  const selLama = $('selectPekerjaLama');
  const pilihanLama = selLama ? selLama.value : "";
  const modeBaru = String(pilihanLama).startsWith("baru:");
  const idLama = modeBaru ? "" : pilihanLama;
  if (!pilihanLama && isAdmin && !isTambahMandor && selLama) isiPekerjaLama(input.value);
  if (!nama || idLama) {
    el.style.display = 'none';
    el.innerHTML = '';
    return;
  }
  const cocok = semuaPekerja.filter(p => namaPekerjaNormal(p.nama_pekerja) === nama);
  if (!cocok.length) {
    el.style.display = 'none';
    el.innerHTML = '';
    return;
  }
  const proyekSekarang = $('selectProyek').value;
  const diProyekLain = cocok.some(p => p.proyek_default !== proyekSekarang);
  const rincian = cocok.map(p =>
    `\u2022 ${esc(p.id_pekerja)} \u2014 ${esc(p.proyek_default)}`
  ).join('<br>');
  const saran = diProyekLain
    ? (isAdmin
      ? 'Jika orang yang sama, pilih lewat "Pekerja Sudah Terdaftar" agar ID lama dipakai.'
      : 'Jika orang yang sama, hubungi admin agar ID lama dipakai.')
    : '';
  el.innerHTML =
    `<b>Nama "${esc(input.value.trim())}" sudah terdaftar:</b><br>${rincian}` +
    (saran ? `<br>${esc(saran)}` : '');
  el.style.display = 'block';
}

// 6. Modal Tambah Mandor / Pekerja
function bukaModal(mandorMode) {
  isTambahMandor = mandorMode;
  const proyek = $('selectProyek').value, mandor = $('selectMandor').value;
  if (!mandorMode && !mandor) return notif("Tambahkan Mandor Baru terlebih dahulu.", false);

  $('modalJudul').textContent = mandorMode ? "Tambah Mandor Baru" : "Tambah Pekerja Baru";
  $('modalSub').textContent = mandorMode ? `Proyek: ${proyek}` : `Proyek: ${proyek} (${mandor})`;
  $('labelNama').textContent = mandorMode ? "Nama Mandor" : "Nama Lengkap";
  $('inputNamaBaru').placeholder = mandorMode ? "Contoh: Mandor Joko" : "Contoh: Slamet Riyadi";
  $('wrapperKeahlian').style.display = mandorMode ? 'none' : 'block';
  // Daftar orang yang sudah terdaftar di proyek LAIN (pakai ID lama).
  // Hanya admin: pelaksana memang tidak menerima data proyek lain dari server.
  const wrapLama = $('wrapperPekerjaLama');
  // "Pekerja lama" lama = pakai ulang ID (multi-proyek). Bidang Workshop
  // memakai ID baru per orang, jadi picker hanya untuk admin non-Workshop.
  if (wrapLama) wrapLama.style.display = (isAdmin && !mandorMode) ? 'block' : 'none';
  if (isAdmin && !mandorMode) {
    isiPekerjaLama("");
    $('selectPekerjaLama').value = "";
    $('inputNamaBaru').readOnly = false;
  } else if ($('selectPekerjaLama')) {
    // Bersihkan opsi lama agar nama pekerja proyek lain tidak tertinggal di DOM.
    $('selectPekerjaLama').innerHTML = '<option value="">— Orang baru —</option>';
  }
  // Bidang: admin selalu bisa pilih (termasuk saat tambah mandor),
  // default mengikuti filter bidang yang sedang aktif.
  // Pelaksana: bidang mengikuti dropdown absen bila ada (>1 bidang, mis.
  // PIN ME bisa ME/Workshop); bila hanya 1 bidang, terkunci ke PIN.
  const wrapBidang = $('wrapperBidang');
  const selBidang = $('selectBidang');
  if (wrapBidang) {
    if (isAdmin) {
      wrapBidang.style.display = 'block';
      const filterAktif = $('selectFilterBidang') ? $('selectFilterBidang').value : "";
      if (selBidang) selBidang.value = filterAktif || "Sipil";
      isiSelectKeahlian(selBidang ? selBidang.value : "Sipil");
    } else if (bidangDiizinkan && bidangDiizinkan.length > 1) {
      wrapBidang.style.display = 'block';
      if (selBidang) {
        selBidang.innerHTML = bidangDiizinkan.map(b =>
          `<option value="${esc(b)}">${esc(b)}</option>`).join('');
        selBidang.value = $('selectFilterBidang') ? $('selectFilterBidang').value : bidangDiizinkan[0];
      }
      isiSelectKeahlian(selBidang ? selBidang.value : "Sipil");
    } else {
      wrapBidang.style.display = 'none';
      isiSelectKeahlian(bidangDiizinkan && bidangDiizinkan[0] ? bidangDiizinkan[0] : (bidangAkses || "Sipil"));
    }
  }
  $('inputNamaBaru').value = "";
  cekNamaDuplikatPekerja();

  $('modalPekerja').showModal();
}

async function simpanPekerja() {
  const nama = $('inputNamaBaru').value.trim();
  if (!nama) return alert("Nama wajib diisi.");

  const proyek = $('selectProyek').value, mandor = $('selectMandor').value;
  const keahlian = isTambahMandor ? "Mandor" : $('selectKeahlian').value;
  const mandorKirim = isTambahMandor
    ? (nama.toLowerCase().startsWith("mandor ") ? nama : `Mandor ${nama}`)
    : mandor;
  const btn = $('btnSimpanModal');

  btn.disabled = true; btn.textContent = "Menyimpan...";

  const pilihanLama = $('selectPekerjaLama') ? $('selectPekerjaLama').value : "";
  const payload = {
    id_pekerja: String(pilihanLama).startsWith("baru:") ? "" : pilihanLama,
    nama_pekerja: nama,
    keahlian: keahlian,
    proyek_default: proyek,
    nama_mandor: mandorKirim,
    bidang: (() => {
      if (isAdmin) return $('selectBidang') ? $('selectBidang').value : "";
      if (bidangDiizinkan && bidangDiizinkan.length > 1) {
        return $('selectBidang') ? $('selectBidang').value : bidangDiizinkan[0];
      }
      return (bidangDiizinkan && bidangDiizinkan[0]) || bidangAkses || "";
    })()
  };

  try {
    let res = await postApi("tambah_pekerja", payload);
    // Server meminta konfirmasi bila nama sama sudah terdaftar di proyek lain
    // (terutama untuk pelaksana yang daftar pekerja proyek lain tidak dimuat).
    if (res.status === "warning") {
      if (!confirm(`${res.message}\n\nTetap daftarkan sebagai orang baru?`)) return;
      payload.konfirmasi_nama_sama = true;
      res = await postApi("tambah_pekerja", payload);
    }

    if (res.status === "success") {
      semuaPekerja.push({
        ...res.pekerja,
        status_hadir: 1,
        jam_lembur: 0,
        uang_makan: 0,
        catatan: "",
        sudah_absen: false,
        _orig_status: null,
        _orig_lembur: null,
        _orig_makan: null,
        _orig_catatan: null
      });
      $('modalPekerja').close();
      const targetMandor = (res.pekerja && res.pekerja.nama_mandor) ? res.pekerja.nama_mandor : mandorKirim;
      if (isTambahMandor) onProyekChange(targetMandor);
      else onMandorChange();
      notif(`${isTambahMandor ? 'Mandor' : 'Pekerja'} "${nama}" berhasil didaftarkan.`, true);
    } else {
      alert(res.message || "Gagal menyimpan.");
    }
  } catch (err) {
    console.error("Gagal simpan pekerja:", err);
    alert(`Gagal terhubung ke server: ${err.message || 'Periksa koneksi internet Anda.'}`);
  } finally {
    btn.disabled = false; btn.textContent = "Simpan";
  }
}
