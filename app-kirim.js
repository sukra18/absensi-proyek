// app-kirim.js - Foto, GPS, kirim absensi, modal tambah
// 4. Kompresi Foto (kamera atau galeri)
function simpanFoto(dataUrl) {
  $('infoFoto').textContent = "Memproses foto...";
  const img = new Image();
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

function getGPS() {
  return new Promise(res => {
    if (!navigator.geolocation) return res("GPS tidak didukung");
    navigator.geolocation.getCurrentPosition(
      p => res(`${p.coords.latitude.toFixed(6)}, ${p.coords.longitude.toFixed(6)}`),
      () => res("GPS gagal/tidak diizinkan"),
      { enableHighAccuracy: true, timeout: 8000 }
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
  const userIsAdmin = Boolean(isAdmin || currentPin === "9281");
  const adaPekerjaBaru = pekerjaDikirim.some(p => !p.sudah_absen);
  if (!userIsAdmin && adaPekerjaBaru && !fotoBase64) return notif("Ambil foto kelompok pekerja terlebih dahulu.", false);

  // Hitung ringkasan khusus pekerja yang dikirim
  const jumlahBaru = pekerjaDikirim.filter(p => !p.sudah_absen).length;
  const jumlahKoreksi = pekerjaDikirim.filter(p => p.sudah_absen).length;
  const jumlahFull = pekerjaDikirim.filter(p => p.status_hadir === 1).length;
  const jumlahSetengah = pekerjaDikirim.filter(p => p.status_hadir === 0.5).length;
  const jumlahAbsen = pekerjaDikirim.filter(p => p.status_hadir === 0).length;
  const totalLembur = pekerjaDikirim.reduce((s, p) => s + (Number(p.jam_lembur) || 0), 0);
  const jumlahMakan = pekerjaDikirim.filter(p => p.uang_makan === 1).length;

  // Rekap biaya: HOK = status_hadir, lembur dibayar per jam, makan per orang
  let totalHok = 0, biayaUpah = 0, biayaLembur = 0, biayaMakan = 0, adaTarif = false;
  pekerjaDikirim.forEach(p => {
    const hok = Number(p.status_hadir) || 0;
    totalHok += hok;
    const upah = Number(p.upah_harian) || 0;
    const tarifLembur = Number(p.tarif_lembur) || 0;
    const tarifMakan = Number(p.tarif_uang_makan) || 0;
    if (upah > 0 || tarifLembur > 0 || tarifMakan > 0) adaTarif = true;
    biayaUpah += upah * hok;
    biayaLembur += tarifLembur * (Number(p.jam_lembur) || 0);
    biayaMakan += tarifMakan * (p.uang_makan === 1 ? 1 : 0);
  });
  const totalBiaya = biayaUpah + biayaLembur + biayaMakan;
  const rupiah = n => "Rp " + Math.round(n).toLocaleString("id-ID");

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
    <div class="konfirmasi-info">
      <div class="konfirmasi-row"><span>Total HOK</span><strong>${totalHok % 1 === 0 ? totalHok : totalHok.toFixed(1)}</strong></div>
      ${adaTarif ? `
      <div class="konfirmasi-row"><span>Upah (HOK)</span><span>${rupiah(biayaUpah)}</span></div>
      <div class="konfirmasi-row"><span>Lembur</span><span>${rupiah(biayaLembur)}</span></div>
      <div class="konfirmasi-row"><span>Uang Makan</span><span>${rupiah(biayaMakan)}</span></div>
      <div class="konfirmasi-row konfirmasi-total"><span>Total Biaya</span><strong>${rupiah(totalBiaya)}</strong></div>
      ` : `<div class="konfirmasi-row"><span>Biaya</span><span style="color:var(--muted);">Upah belum diisi di Master_Pekerja</span></div>`}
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
    const data = await getApi(`?pin=${encodeURIComponent(currentPin)}&tanggal=${tgl}`);
    if (data.status !== "success") {
      notif("Gagal memuat data dari server.", false);
      return;
    }

    semuaPekerja = (data.daftar_pekerja || []).map(p => {
      const sh = p.status_hadir !== undefined ? p.status_hadir : 1;
      const jl = Number(p.jam_lembur || 0);
      const um = Number(p.uang_makan || 0);
      const ct = p.catatan || "";
      const sudah = !!p.sudah_absen;
      return {
        ...p,
        status_hadir: sh, jam_lembur: jl, uang_makan: um, catatan: ct, sudah_absen: sudah,
        _orig_status: sudah ? sh : null,
        _orig_lembur: sudah ? jl : null,
        _orig_makan: sudah ? um : null,
        _orig_catatan: sudah ? ct : null
      };
    });
    operatorPerMandor = data.operator_per_mandor || {};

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
  $('inputNamaBaru').value = "";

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

  try {
    const res = await postApi("tambah_pekerja", {
      nama_pekerja: nama,
      keahlian: keahlian,
      proyek_default: proyek,
      nama_mandor: mandorKirim
    });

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
