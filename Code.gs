// ==========================================
// KONFIGURASI SISTEM ABSENSI
// ==========================================
const CONFIG = {
  // PIN Master disimpan di Script Properties agar tidak hardcode di source
  // Setup: Apps Script Editor → Project Settings → Script Properties → tambah key PIN_MASTER value 9281
  get PIN_MASTER() {
    return (
      PropertiesService.getScriptProperties().getProperty("PIN_MASTER") || ""
    );
  },
  FOLDER_FOTO_ID: "1W5G8yEWt2a2_2m77p1_MaG1bhuS3r7l-",
  SHEET_PROYEK: "Master_Proyek",
  SHEET_MASTER: "Master_Pekerja",
  SHEET_LOG: "Log_Absensi",
  TIMEZONE: "Asia/Jakarta",
};

const getSheet = (name) =>
  SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name);

/**
 * Normalisasi nama bidang: "me" / "M/E" / "mekanikal elektrikal" -> "ME"
 */
function normalizeBidang(val) {
  const s = String(val || "").trim().toUpperCase();
  if (!s) return "Sipil";
  if (/^M[\s\/\-.]*E$/.test(s) || s.indexOf("MEKANIKAL") === 0) return "ME";
  return "Sipil";
}

// Cocokkan pekerja dengan bidang akses: bidang kosong (admin) = semua
function cocokBidang(pekerjaBidang, aksesBidang) {
  if (!aksesBidang) return true;
  return normalizeBidang(pekerjaBidang) === normalizeBidang(aksesBidang);
}

/**
 * Helper Verifikasi PIN (Mendukung PIN Khusus Per Proyek di Tab Master_Proyek & PIN Master Admin)
 * Dilengkapi Rate Limiting berbasis CacheService untuk Mencegah Brute Force PIN
 */
function verifikasiAksesPin(pinInput) {
  const pin = String(pinInput || "").trim();
  if (!pin) return { valid: false, message: "PIN belum diisi." };

  const cache = CacheService.getScriptCache();
  const failKey = "pin_fail_count";
  const lockKey = "pin_lock_until";

  // Cek apakah sistem sedang terkunci sementara karena percobaan gagal berulang
  const isLocked = cache.get(lockKey);
  if (isLocked) {
    return {
      valid: false,
      message:
        "Terlalu banyak percobaan PIN salah. Sistem dikunci selama 5 menit demi keamanan.",
    };
  }

  // 1. Cek PIN Master Admin Kantor
  if (pin === CONFIG.PIN_MASTER) {
    cache.remove(failKey); // Reset percobaan jika berhasil
    return { valid: true, isAdmin: true, proyekFilter: null, pelaksana: null };
  }

  // 2. Cek PIN Khusus Proyek di Tab Master_Proyek (Kolom D)
  const sheetProyek = getSheet(CONFIG.SHEET_PROYEK);
  if (sheetProyek) {
    const dataP = sheetProyek.getDataRange().getValues();
    const headerRow = dataP.findIndex((r) =>
      r.some((c) => String(c).trim() === "Nama_Proyek")
    );
    const startIdx = Math.max(1, headerRow + 1);

    // Cari kolom "PIN_Proyek" atau default ke kolom D (index 3)
    let pinColIdx = 3;
    let bidangColIdx = 4;
    if (headerRow >= 0) {
      const idx = dataP[headerRow].findIndex((c) => /pin/i.test(String(c)));
      if (idx >= 0) pinColIdx = idx;
      const idxB = dataP[headerRow].findIndex((c) => /bidang/i.test(String(c)));
      if (idxB >= 0) bidangColIdx = idxB;
    }

    for (let i = startIdx; i < dataP.length; i++) {
      const row = dataP[i];
      const nama = String(row[0] || "").trim();
      const pelaksana = String(row[1] || "").trim();
      const status = String(row[2] || "").trim();
      const pinProyek = String(row[pinColIdx] || "").trim();
      const bidang = normalizeBidang(row[bidangColIdx]);

      if (nama && pinProyek && pinProyek === pin) {
        if (status.toLowerCase() === "nonaktif") {
          return {
            valid: false,
            message: `Proyek "${nama}" berstatus Nonaktif.`,
          };
        }
        cache.remove(failKey); // Reset jika berhasil login
        return {
          valid: true,
          isAdmin: false,
          proyekFilter: nama,
          bidangFilter: bidang,
          pelaksana: pelaksana || "-",
        };
      }
    }
  }

  // Catat percobaan gagal untuk proteksi Brute Force (Maksimal 10x gagal berturut-turut)
  let failCount = parseInt(cache.get(failKey) || "0", 10) + 1;
  if (failCount >= 10) {
    cache.put(lockKey, "locked", 300); // Kunci selama 300 detik (5 menit)
    cache.remove(failKey);
    return {
      valid: false,
      message:
        "PIN Proyek salah 10 kali. Akses dibekukan sementara selama 5 menit.",
    };
  } else {
    cache.put(failKey, String(failCount), 600); // Simpan hitungan selama 10 menit
  }

  return {
    valid: false,
    message: `PIN Proyek tidak dikenali. (Sisa percobaan: ${10 - failCount})`,
  };
}

/**
 * 1. GET: Ambil Daftar Proyek & Pekerja Aktif + Status Absen Hari Ini
 */
function doGet(e) {
  try {
    const auth = verifikasiAksesPin(e.parameter.pin);
    if (!auth.valid) {
      return jsonRes({
        status: "error",
        message: auth.message || "PIN Proyek salah.",
      });
    }

    // Mode khusus: riwayat absensi rentang tanggal (read-only)
    if (String(e.parameter.mode || "").trim() === "riwayat") {
      return handleRiwayat(auth, e.parameter);
    }

    const daftarProyek = [],
      proyekSet = new Set();
    const sheetProyek = getSheet(CONFIG.SHEET_PROYEK);

    // Gunakan tanggal dari parameter jika ada, default hari ini WIB
    const paramTgl = (e.parameter.tanggal || "").trim();
    const todayStr = paramTgl || Utilities.formatDate(
      new Date(),
      CONFIG.TIMEZONE,
      "yyyy-MM-dd"
    );

    // 1. Ambil data proyek (Admin = semua, Pelaksana = proyek sendiri)
    if (auth.isAdmin) {
      if (sheetProyek) {
        const dataP = sheetProyek.getDataRange().getValues();
        const startIdx = Math.max(
          1,
          dataP.findIndex((r) => r[0] === "Nama_Proyek") + 1
        );
        for (let i = startIdx; i < dataP.length; i++) {
          const [nama, pelaksana, status] = dataP[i].map((v) =>
            String(v || "").trim()
          );
          if (nama && (status.toLowerCase() === "aktif" || !status)) {
            // Satu proyek bisa punya >1 baris (Sipil & ME) — cukup tampil sekali
            if (proyekSet.has(nama)) continue;
            daftarProyek.push({
              nama_proyek: nama,
              pelaksana_lapangan: pelaksana || "-",
            });
            proyekSet.add(nama);
          }
        }
      }
    } else {
      daftarProyek.push({
        nama_proyek: auth.proyekFilter,
        pelaksana_lapangan: auth.pelaksana,
      });
      proyekSet.add(auth.proyekFilter);
    }

    // 2. Kumpulkan data siapa saja yang SUDAH diabsen hari ini dari Log_Absensi
    const sheetLog = getSheet(CONFIG.SHEET_LOG);
    const sudahAbsenMap = {};
    // Track operator terakhir per mandor+proyek+tanggal
    const operatorPerMandor = {};
    if (sheetLog) {
      const logData = sheetLog.getDataRange().getValues();
      for (let i = 1; i < logData.length; i++) {
        const rowTgl = logData[i][1]; // Kolom B: Tanggal
        const tglFormatted = formatTglStr(rowTgl);
        if (tglFormatted === todayStr) {
          const rowProyek = String(logData[i][2] || "").trim(); // Kolom C: Nama_Proyek
          // Hanya muat data absensi proyek yang berhak diakses
          if (auth.isAdmin || rowProyek === auth.proyekFilter) {
            const id = String(logData[i][5] || "").trim(); // Kolom F: ID_Pekerja
            const rowMandor = String(logData[i][3] || "").trim(); // Kolom D: Nama_Mandor
            const rowOperator = String(logData[i][4] || "").trim(); // Kolom E: Nama_Operator
            if (id && rowProyek) {
              // Kunci unik: ID_Pekerja + Nama_Proyek (Mendukung 1 pekerja di multi proyek dalam 1 hari)
              sudahAbsenMap[`${id}___${rowProyek}`] = {
                status_hadir: Number(logData[i][8]),
                jam_lembur: Number(logData[i][9] || 0),
                uang_makan: Number(logData[i][10] || 0),
                catatan: String(logData[i][13] || ""),
              };
            }
            // Catat operator terakhir per mandor+proyek
            if (rowMandor && rowProyek && rowOperator) {
              operatorPerMandor[`${rowMandor}___${rowProyek}`] = rowOperator;
            }
          }
        }
      }
    }

    // 3. Ambil data pekerja dari Master_Pekerja (HANYA milik proyek yang diakses)
    const dataM = getSheet(CONFIG.SHEET_MASTER).getDataRange().getValues();
    const pekerjaAktif = [];

    for (let i = 1; i < dataM.length; i++) {
      const [id, nama, keahlian, proyek, mandor, status, , , , bidangRaw] = dataM[i].map((v) =>
        String(v || "").trim()
      );
      const bidang = normalizeBidang(bidangRaw);

      // Filter ketat: jika pelaksana, abaikan total seluruh pekerja proyek lain
      if (!auth.isAdmin && proyek !== auth.proyekFilter) continue;
      // Filter bidang: mandor Sipil tidak boleh melihat pekerja ME (dan sebaliknya)
      if (!cocokBidang(bidang, auth.bidangFilter)) continue;

      if (auth.isAdmin && proyek && !proyekSet.has(proyek)) {
        daftarProyek.push({ nama_proyek: proyek, pelaksana_lapangan: "-" });
        proyekSet.add(proyek);
      }
      if (id && status.toLowerCase() === "aktif") {
        const lookupKey = `${id}___${proyek}`;
        const infoAbsen = sudahAbsenMap[lookupKey];
        pekerjaAktif.push({
          id_pekerja: id,
          nama_pekerja: nama,
          keahlian,
          bidang,
          proyek_default: proyek,
          nama_mandor: mandor,
          sudah_absen: !!infoAbsen,
          status_hadir: infoAbsen ? infoAbsen.status_hadir : 1,
          jam_lembur: infoAbsen ? infoAbsen.jam_lembur : 0,
          uang_makan: infoAbsen ? infoAbsen.uang_makan : 0,
          catatan: infoAbsen ? infoAbsen.catatan : "",
        });
      }
    }

    return jsonRes({
      status: "success",
      is_admin: auth.isAdmin,
      proyek_terkunci: auth.proyekFilter || "",
      bidang_terkunci: auth.bidangFilter || "",
      daftar_proyek: daftarProyek,
      daftar_pekerja: pekerjaAktif,
      operator_per_mandor: operatorPerMandor,
    });
  } catch (err) {
    return jsonRes({
      status: "error",
      message: "Gagal memuat data: " + err.message,
    });
  }
}

/**
 * 1b. GET mode=riwayat: Daftar absensi dalam rentang tanggal (read-only)
 * Parameter: pin, dari, sampai (yyyy-MM-dd)
 */
function handleRiwayat(auth, param) {
  const dari = String(param.dari || "").trim();
  const sampai = String(param.sampai || dari).trim();

  if (!/^\d{4}-\d{2}-\d{2}$/.test(dari) || !/^\d{4}-\d{2}-\d{2}$/.test(sampai)) {
    return jsonRes({
      status: "error",
      message: "Format tanggal harus yyyy-MM-dd.",
    });
  }
  if (dari > sampai) {
    return jsonRes({
      status: "error",
      message: "Tanggal awal tidak boleh melebihi tanggal akhir.",
    });
  }

  // Batasi rentang maksimal 31 hari agar tidak membebani server
  const selisihHari =
    (new Date(sampai + "T00:00:00Z") - new Date(dari + "T00:00:00Z")) / 86400000;
  if (selisihHari > 31) {
    return jsonRes({
      status: "error",
      message: "Rentang maksimal 31 hari.",
    });
  }

  // Proyek yang boleh dilihat. Pelaksana terkunci ke proyeknya sendiri;
  // admin boleh pilih satu proyek (param proyek) atau semua bila kosong.
  let proyekDiminta = String(param.proyek || "").trim();
  if (!auth.isAdmin) {
    proyekDiminta = auth.proyekFilter || "";
    if (!proyekDiminta) {
      return jsonRes({ status: "error", message: "PIN tidak terhubung ke proyek mana pun." });
    }
  }

  const sheetLog = getSheet(CONFIG.SHEET_LOG);
  if (!sheetLog) {
    return jsonRes({ status: "error", message: "Sheet log tidak ditemukan." });
  }

  const logData = sheetLog.getDataRange().getValues();

  // Bidang pekerja diambil dari Master_Pekerja (log lama belum punya kolomnya).
  // Kunci ID+Proyek: satu orang bisa beda bidang di proyek berbeda.
  const bidangPerKunci = {};
  if (auth.bidangFilter) {
    const sheetMaster = getSheet(CONFIG.SHEET_MASTER);
    if (sheetMaster) {
      const dataM = sheetMaster.getDataRange().getValues();
      for (let i = 1; i < dataM.length; i++) {
        const id = String(dataM[i][0] || "").trim();
        const pr = String(dataM[i][3] || "").trim();
        if (id) bidangPerKunci[`${id}___${pr}`] = normalizeBidang(dataM[i][9]);
      }
    }
  }

  const baris = [];
  const proyekSet = new Set();
  const mandorSet = new Set();
  const pekerjaSet = new Set();
  let totalJamLembur = 0;
  let totalMakan = 0;
  let totalHok = 0;

  for (let i = 1; i < logData.length; i++) {
    const tgl = formatTglStr(logData[i][1]); // B: Tanggal
    if (!tgl || tgl < dari || tgl > sampai) continue;

    const proyek = String(logData[i][2] || "").trim(); // C
    // Kunci proyek: pelaksana hanya proyeknya, admin hanya proyek yang dipilih
    if (proyekDiminta && proyek !== proyekDiminta) continue;
    if (!auth.isAdmin && proyek !== auth.proyekFilter) continue;

    const mandor = String(logData[i][3] || "").trim(); // D
    const idPekerja = String(logData[i][5] || "").trim(); // F
    // Bidang: kolom O (baru), fallback ke Master_Pekerja via ID+Proyek untuk log lama
    const bidangLog = String(logData[i][14] || "").trim(); // O
    const bidangBaris = bidangLog
      ? normalizeBidang(bidangLog)
      : bidangPerKunci[`${idPekerja}___${proyek}`];
    if (!cocokBidang(bidangBaris, auth.bidangFilter)) continue;
    const namaPekerja = String(logData[i][6] || "").trim(); // G
    const keahlian = String(logData[i][7] || "").trim(); // H
    const statusHadir = Number(logData[i][8]) || 0; // I
    const jamLembur = Number(logData[i][9]) || 0; // J
    const uangMakan = Number(logData[i][10]) || 0; // K
    const catatan = String(logData[i][13] || ""); // N

    if (!idPekerja || !proyek) continue;

    baris.push({
      tanggal: tgl,
      nama_proyek: proyek,
      nama_mandor: mandor,
      nama_operator: String(logData[i][4] || "").trim(),
      id_pekerja: idPekerja,
      nama_pekerja: namaPekerja,
      keahlian,
      bidang: bidangBaris || "",
      status_hadir: statusHadir,
      jam_lembur: jamLembur,
      uang_makan: uangMakan,
      catatan,
      ada_foto: String(logData[i][12] || "").trim() !== "-",
    });

    if (proyek) proyekSet.add(proyek);
    if (mandor) mandorSet.add(mandor);
    pekerjaSet.add(idPekerja);
    totalHok += statusHadir;
    totalJamLembur += jamLembur;
    totalMakan += uangMakan;
  }

  // Urutkan: tanggal terbaru dulu, lalu proyek, mandor, nama
  baris.sort((a, b) => {
    if (a.tanggal !== b.tanggal) return a.tanggal < b.tanggal ? 1 : -1;
    if (a.nama_proyek !== b.nama_proyek) return a.nama_proyek.localeCompare(b.nama_proyek);
    if (a.nama_mandor !== b.nama_mandor) return a.nama_mandor.localeCompare(b.nama_mandor);
    return a.nama_pekerja.localeCompare(b.nama_pekerja);
  });

  // Rekap per tanggal
  const perTanggal = {};
  baris.forEach((b) => {
    if (!perTanggal[b.tanggal]) {
      perTanggal[b.tanggal] = { tanggal: b.tanggal, jumlah: 0, hok: 0, lembur: 0, hadir: 0 };
    }
    const t = perTanggal[b.tanggal];
    t.jumlah++;
    t.hok += b.status_hadir;
    t.lembur += b.jam_lembur;
    if (b.status_hadir > 0) t.hadir++;
  });

  return jsonRes({
    status: "success",
    is_admin: auth.isAdmin,
    dari,
    sampai,
    proyek: proyekDiminta || "",
    proyek_terkunci: auth.isAdmin ? "" : (auth.proyekFilter || ""),
    daftar_riwayat: baris,
    per_tanggal: Object.values(perTanggal).sort((a, b) => (a.tanggal < b.tanggal ? 1 : -1)),
    ringkasan: {
      jumlah_baris: baris.length,
      jumlah_pekerja: pekerjaSet.size,
      jumlah_proyek: proyekSet.size,
      jumlah_mandor: mandorSet.size,
      total_hok: totalHok,
      total_lembur: totalJamLembur,
      total_makan: totalMakan,
    },
  });
}

/**
 * 2. POST: Terima Data Absensi & Tambah Pekerja Baru
 */
function doPost(e) {
  try {
    const payload = JSON.parse(e.postData.contents);

    const auth = verifikasiAksesPin(payload.pin);
    if (!auth.valid) {
      return jsonRes({
        status: "error",
        message: auth.message || "PIN Proyek tidak valid.",
      });
    }

    // Proteksi Server: Pelaksana dilarang memanipulasi proyek orang lain
    if (!auth.isAdmin) {
      if (payload.nama_proyek && payload.nama_proyek !== auth.proyekFilter) {
        return jsonRes({
          status: "error",
          message: "Akses ditolak: bukan proyek Anda.",
        });
      }
      if (
        payload.proyek_default &&
        payload.proyek_default !== auth.proyekFilter
      ) {
        return jsonRes({
          status: "error",
          message: "Akses ditolak: bukan proyek Anda.",
        });
      }
    }

    if (payload.action === "tambah_pekerja")
      return handleTambahPekerja(payload, auth);
    if (payload.action === "kirim_absensi") return handleKirimAbsensi(payload, auth);
    return jsonRes({ status: "error", message: "Aksi tidak dikenali." });
  } catch (err) {
    return jsonRes({
      status: "error",
      message: "Gangguan server: " + err.message,
    });
  }
}

/**
 * TAMBAH PEKERJA BARU (Ke Tab Master_Pekerja)
 */
function handleTambahPekerja(payload, auth) {
  const namaPekerja = sanitizeText(payload.nama_pekerja);
  if (!namaPekerja)
    return jsonRes({ status: "error", message: "Nama pekerja wajib diisi." });

  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000); // Batas waktu tunggu dinaikkan ke 30 detik
    const sheet = getSheet(CONFIG.SHEET_MASTER);
    const lastRow = getActualLastRow(sheet, 1);

    // Penomoran ID otomatis berbasis angka ID tertinggi (aman dari duplikat).
    // Bila payload membawa id_pekerja yang sudah ada, pakai ID itu — inilah
    // cara mendaftarkan orang yang sama ke proyek lain.
    const allIds = sheet
      .getRange(2, 1, Math.max(lastRow - 1, 1), 4)
      .getValues();
    const idDiminta = sanitizeText(payload.id_pekerja);
    let newId;
    if (idDiminta) {
      const ada = allIds.some((r) => String(r[0] || "").trim() === idDiminta);
      if (!ada) {
        return jsonRes({
          status: "error",
          message: `ID ${idDiminta} tidak ditemukan di Master_Pekerja.`,
        });
      }
      newId = idDiminta;
    } else {
      const maxNum = allIds.reduce(
        (max, [id]) =>
          Math.max(max, parseInt(String(id || "").match(/\d+/) || 0, 10)),
        0
      );
      newId = "PKR-" + String(maxNum + 1).padStart(3, "0");
    }

    // Validasi & Batasi Angka Upah (Maksimal 1 juta per hari untuk mencegah eksploitasi)
    const upah = clampNumber(payload.upah_harian, 0, 1000000, 0);
    const lembur = clampNumber(
      payload.tarif_lembur,
      0,
      200000,
      upah > 0 ? Math.ceil(upah / 7 / 100) * 100 : 0
    );
    const makan = clampNumber(payload.tarif_uang_makan, 0, 100000, 10000);

    const mandorInput = sanitizeText(payload.nama_mandor);
    const keahlianInput = sanitizeText(payload.keahlian);
    const proyekInput = sanitizeText(payload.proyek_default);
    // Bidang: pelaksana selalu terikat bidang PIN-nya, admin boleh pilih
    const bidangInput = auth && !auth.isAdmin
      ? (auth.bidangFilter || "Sipil")
      : normalizeBidang(payload.bidang);
    // Keahlian ME dibatasi: Mandor / Tukang / Kuli. Sipil pakai daftar bebasnya.
    const KEAHLIAN_ME = ["Mandor", "Tukang", "Kuli"];
    const keahlianFinal = bidangInput === "ME" && KEAHLIAN_ME.indexOf(keahlianInput) < 0
      ? "Tukang"
      : keahlianInput;
    const isMandor = keahlianFinal.indexOf("Mandor") === 0;

    // Standarisasi: Pastikan Kolom E (Nama_Mandor) selalu diawali "Mandor "
    let mandor = mandorInput;
    if (isMandor || !mandor) {
      const baseName = mandor || namaPekerja;
      mandor = baseName.toLowerCase().startsWith("mandor")
        ? baseName
        : `Mandor ${baseName}`;
    } else if (mandor && !mandor.toLowerCase().startsWith("mandor")) {
      mandor = `Mandor ${mandor}`;
    }

    const targetRow = lastRow + 1;

    // Tolak pendaftaran ganda: orang yang sama tidak boleh punya 2 baris
    // di proyek yang sama (selain itu muncul dobel di daftar absensi).
    const sudahAda = allIds.some(
      (r) =>
        String(r[0] || "").trim() === newId &&
        String(r[3] || "").trim() === proyekInput
    );
    if (sudahAda) {
      return jsonRes({
        status: "error",
        message: `${namaPekerja} (${newId}) sudah terdaftar di ${proyekInput}.`,
      });
    }

    const newRow = [
      newId,
      namaPekerja,
      keahlianFinal,
      proyekInput,
      mandor,
      "Aktif",
      upah,
      lembur,
      makan,
      bidangInput,
    ];

    if (targetRow > sheet.getMaxRows())
      sheet.insertRowAfter(sheet.getMaxRows());
    if (lastRow >= 1) {
      try {
        const prevRange = sheet.getRange(lastRow, 1, 1, 10);
        const targetRange = sheet.getRange(targetRow, 1, 1, 10);
        // Salin format tampilan (border, font, warna) tanpa menimpa aturan validasi data
        prevRange.copyTo(
          targetRange,
          SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
          false
        );
      } catch (_) {}
    }

    try {
      sheet.getRange(targetRow, 1, 1, 10).setValues([newRow]);
    } catch (errWrite) {
      // Fallback aman jika sheet disetel tolak masukan ketat
      sheet.getRange(targetRow, 1, 1, 10).clearDataValidations();
      sheet.getRange(targetRow, 1, 1, 10).setValues([newRow]);
    }

    // Jika pekerja adalah Mandor, otomatis catat namanya ke daftar referensi Master_Proyek Kolom F
    if (isMandor) {
      try {
        const sheetProyek = getSheet(CONFIG.SHEET_PROYEK);
        if (sheetProyek) {
          const lastPRow = Math.max(sheetProyek.getLastRow(), 5);
          const existingF = sheetProyek
            .getRange(5, 6, Math.max(lastPRow - 4, 1), 1)
            .getValues()
            .flat()
            .map((v) => String(v || "").trim())
            .filter(Boolean);

          if (mandor && !existingF.includes(mandor)) {
            let targetFRow = 5;
            while (sheetProyek.getRange(targetFRow, 6).getValue()) {
              targetFRow++;
            }
            sheetProyek.getRange(targetFRow, 6).setValue(mandor);
          }
        }
      } catch (_) {}
    }

    return jsonRes({
      status: "success",
      message: "Pekerja baru berhasil didaftarkan.",
      pekerja: {
        id_pekerja: newId,
        nama_pekerja: payload.nama_pekerja,
        keahlian: keahlianFinal,
        bidang: bidangInput,
        proyek_default: payload.proyek_default || "",
        nama_mandor: mandor,
        sudah_absen: false,
        status_hadir: 1,
        jam_lembur: 0,
        uang_makan: 0,
        catatan: "",
      },
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * SIMPAN ABSENSI HARIAN (ANTI DUPLIKAT DENGAN SISTEM UPSERT)
 * auth dipakai untuk menolak item di luar bidang PIN.
 */
function handleKirimAbsensi(payload, auth) {
  // Peta bidang per pekerja (kunci ID+Proyek) — dipakai untuk validasi akses
  // dan untuk mengisi kolom O pada setiap baris log.
  const bidangPerKunci = {};
  try {
    const dataM = getSheet(CONFIG.SHEET_MASTER).getDataRange().getValues();
    for (let i = 1; i < dataM.length; i++) {
      const id = String(dataM[i][0] || "").trim();
      const pr = String(dataM[i][3] || "").trim();
      if (id) bidangPerKunci[`${id}___${pr}`] = normalizeBidang(dataM[i][9]);
    }
  } catch (_) {}

  // Tolak item yang bidangnya bukan hak PIN ini (cegah kirim lintas bidang)
  if (auth && !auth.isAdmin && auth.bidangFilter) {
    const daftarCek = payload.daftar_absensi || [];
    const prKirim = String(payload.nama_proyek || "").trim();
    for (let i = 0; i < daftarCek.length; i++) {
      const idCek = String((daftarCek[i] || {}).id_pekerja || "").trim();
      if (!cocokBidang(bidangPerKunci[`${idCek}___${prKirim}`], auth.bidangFilter)) {
        return jsonRes({
          status: "error",
          message: "Akses ditolak: pekerja bukan bagian bidang Anda.",
        });
      }
    }
  }
  const now = new Date();
  const timestamp = Utilities.formatDate(
    now,
    CONFIG.TIMEZONE,
    "yyyy-MM-dd HH:mm:ss"
  );
  const jamWib = Utilities.formatDate(now, CONFIG.TIMEZONE, "HH:mm");

  // Gunakan tanggal dari frontend jika dikirim, default hari ini WIB
  const paramTgl = (payload.tanggal_absensi || "").trim();
  const tglStr = paramTgl || Utilities.formatDate(now, CONFIG.TIMEZONE, "yyyy-MM-dd");
  const tanggalDate = new Date(tglStr.replace(/-/g, "/") + " 00:00:00");

  const daftar = payload.daftar_absensi || [];
  if (!daftar.length)
    return jsonRes({ status: "error", message: "Daftar absensi kosong." });

  // 1. Validasi Ukuran Foto Base64 (Maksimal 6 MB untuk cegah DoS kuota Drive)
  const fotoStr = String(payload.foto_base64 || "");
  if (fotoStr.length > 8 * 1024 * 1024) {
    return jsonRes({
      status: "error",
      message: "Ukuran foto terlalu besar. Silakan ambil ulang foto.",
    });
  }

  // Simpan foto ke Google Drive DILUAR LOCK (agar upload foto tidak memblokir antrean server)
  const linkFoto = fotoStr
    ? simpanFotoKeDrive(fotoStr, payload.nama_proyek, tglStr, jamWib)
    : "-";

  // 2. Kunci Spreadsheet HANYA saat proses penulisan ke sheet Log_Absensi (< 0.5 detik)
  const lock = LockService.getScriptLock();
  try {
    lock.waitLock(30000); // Batas waktu tunggu dinaikkan ke 30 detik
    const sheet = getSheet(CONFIG.SHEET_LOG);

    // Peta baris yang sudah ada hari ini di Log_Absensi per Proyek:
    // key = ID_Pekerja + "___" + Nama_Proyek -> nomor baris (1-based)
    // Ini memungkinkan pekerja yang sama bekerja di 2 proyek berbeda pada hari yang sama tanpa saling menimpa
    const logValues = sheet.getDataRange().getValues();
    const existingRowMap = {};
    for (let i = 1; i < logValues.length; i++) {
      const rowTgl = logValues[i][1];
      const rowTglStr = formatTglStr(rowTgl);
      if (rowTglStr === tglStr) {
        const rowProyek = String(logValues[i][2] || "").trim(); // Kolom C: Nama_Proyek
        const id = String(logValues[i][5] || "").trim(); // Kolom F: ID_Pekerja
        if (id && rowProyek) existingRowMap[`${id}___${rowProyek}`] = i + 1;
      }
    }

    // Validasi Keamanan: Batasi jumlah pekerja dalam satu kali kirim (Maksimal 200 pekerja per batch)
    if (daftar.length > 200) {
      return jsonRes({
        status: "error",
        message:
          "Jumlah data melebihi batas wajar (maksimal 200 pekerja per kirim).",
      });
    }

    const rowsToInsert = [];
    let updateCount = 0;

    daftar.forEach((item) => {
      const lookupKey = `${item.id_pekerja}___${payload.nama_proyek}`;
      const existingRow = existingRowMap[lookupKey];
      const prevFoto = existingRow
        ? String(logValues[existingRow - 1][12] || "-")
        : "-";
      // Untuk baris yg sudah ada: pertahankan foto asli (jangan timpa dgn foto batch baru)
      // Untuk baris baru: gunakan foto yang diupload, atau "-" jika tidak ada
      const fotoFinal = existingRow
        ? prevFoto
        : linkFoto !== "-"
        ? linkFoto
        : "-";

      // Validasi Keamanan & Sanitasi Nilai Setiap Pekerja
      let sh = Number(item.status_hadir);
      if (sh !== 1 && sh !== 0.5 && sh !== 0) sh = 1; // Hanya boleh 1, 0.5, atau 0

      const jl = clampNumber(item.jam_lembur, 0, 12, 0); // Maksimal lembur 12 jam
      const um =
        jl >= 7 || Number(item.uang_makan) === 1
          ? sh === 0
            ? 0
            : Number(item.uang_makan)
            ? 1
            : 0
          : 0;
      const catatanClean = sanitizeText(item.catatan);

      const prBaris = String(payload.nama_proyek || "").trim();
      const bidangBaris = bidangPerKunci[`${String(item.id_pekerja || "").trim()}___${prBaris}`] || "";
      const rowData = [
        timestamp, // A: Timestamp
        tanggalDate, // B: Tanggal
        sanitizeText(payload.nama_proyek), // C: Nama_Proyek
        sanitizeText(payload.nama_mandor || item.nama_mandor || "-"), // D: Nama_Mandor
        sanitizeText(payload.nama_operator), // E: Nama_Operator
        sanitizeText(item.id_pekerja), // F: ID_Pekerja
        sanitizeText(item.nama_pekerja), // G: Nama_Pekerja
        sanitizeText(item.keahlian), // H: Keahlian
        sh, // I: Status_Hadir (Validated: 1, 0.5, 0)
        jl, // J: Jam_Lembur (Validated: 0..12)
        um, // K: Uang_Makan (Validated: 0/1)
        sanitizeText(payload.koordinat_gps || "-"), // L: Koordinat_GPS
        fotoFinal, // M: Link_Foto_Bukti
        catatanClean, // N: Catatan (Sanitized from Formula Injection)
        bidangBaris, // O: Bidang pekerja di proyek ini (Sipil/ME)
      ];

      if (existingRow) {
        // Pertahankan Timestamp asli (Kolom A) — hanya perbarui Kolom B–N
        rowData[0] = logValues[existingRow - 1][0];
        sheet.getRange(existingRow, 1, 1, 15).setValues([rowData]);
        updateCount++;
      } else {
        rowsToInsert.push(rowData);
      }
    });

    if (rowsToInsert.length > 0) {
      const lastRow = getActualLastRow(sheet, 1);
      const startRow = lastRow + 1;
      const neededRows = startRow + rowsToInsert.length - 1;
      if (neededRows > sheet.getMaxRows())
        sheet.insertRowsAfter(
          sheet.getMaxRows(),
          neededRows - sheet.getMaxRows()
        );
      if (lastRow >= 1) {
        try {
          sheet
            .getRange(lastRow, 1, 1, 15)
            .copyTo(
              sheet.getRange(startRow, 1, rowsToInsert.length, 15),
              SpreadsheetApp.CopyPasteType.PASTE_FORMAT,
              false
            );
        } catch (_) {}
      }
      try {
        sheet
          .getRange(startRow, 1, rowsToInsert.length, 14)
          .clearDataValidations();
      } catch (_) {}
      sheet
        .getRange(startRow, 1, rowsToInsert.length, 14)
        .setValues(rowsToInsert);
    }

    const msg =
      rowsToInsert.length && updateCount
        ? `Tersimpan: ${rowsToInsert.length} data baru & ${updateCount} data diperbarui.`
        : rowsToInsert.length
        ? `Absensi ${rowsToInsert.length} pekerja berhasil disimpan.`
        : `${updateCount} data absensi berhasil diperbarui.`;

    return jsonRes({
      status: "success",
      message: `${msg} (${jamWib} WIB)`,
      jumlah_tersimpan: rowsToInsert.length + updateCount,
      link_foto: linkFoto,
    });
  } finally {
    lock.releaseLock();
  }
}

/**
 * HELPER: Format Nilai Tanggal Apapun ke YYYY-MM-DD
 */
function formatTglStr(val) {
  if (!val) return "";
  if (val instanceof Date)
    return Utilities.formatDate(val, CONFIG.TIMEZONE, "yyyy-MM-dd");
  if (typeof val === "number") {
    const d = new Date(Math.round((val - 25569) * 86400 * 1000));
    return Utilities.formatDate(d, CONFIG.TIMEZONE, "yyyy-MM-dd");
  }
  const s = String(val).trim().split("T")[0];
  if (s.includes("/")) {
    const p = s.split("/");
    if (p[0].length === 4)
      return `${p[0]}-${p[1].padStart(2, "0")}-${p[2].padStart(2, "0")}`;
    return `${p[2]}-${p[1].padStart(2, "0")}-${p[0].padStart(2, "0")}`;
  }
  return s;
}

/**
 * HELPER: Ambil / Buat Folder Foto di Google Drive
 */
function getFolderBukti() {
  if (CONFIG.FOLDER_FOTO_ID && CONFIG.FOLDER_FOTO_ID.trim()) {
    try {
      return DriveApp.getFolderById(CONFIG.FOLDER_FOTO_ID.trim());
    } catch (_) {}
  }
  const folderName = "Foto_Absensi_Proyek";
  const folders = DriveApp.getFoldersByName(folderName);
  return folders.hasNext() ? folders.next() : DriveApp.createFolder(folderName);
}

/**
 * HELPER: Simpan Foto Base64 ke Google Drive
 */
function simpanFotoKeDrive(base64, namaProyek, tanggal, jamWib) {
  try {
    const cleanBase64 = base64.includes(",") ? base64.split(",")[1] : base64;
    // Validasi format Base64 yang valid (A-Z, a-z, 0-9, +, /, =)
    if (!/^[A-Za-z0-9+/=]+$/.test(cleanBase64.substring(0, 1000))) {
      return "-";
    }
    const blob = Utilities.newBlob(
      Utilities.base64Decode(cleanBase64),
      "image/jpeg",
      `Absensi_${String(namaProyek || "Proyek").replace(
        /[^a-zA-Z0-9_-]/g,
        "_"
      )}_${tanggal}_${String(jamWib || "").replace(":", "")}.jpg`
    );
    const file = getFolderBukti().createFile(blob);
    try {
      file.setSharing(
        DriveApp.Access.ANYONE_WITH_LINK,
        DriveApp.Permission.VIEW
      );
    } catch (_) {}
    return file.getUrl();
  } catch (err) {
    return "Gagal upload: " + err.message;
  }
}

/**
 * HELPER: Cari Baris Terakhir yang Terisi Data (Bebas dari Baris Kosong Berborder)
 */
function getActualLastRow(sheet, col = 1) {
  const vals = sheet.getRange(1, col, sheet.getMaxRows(), 1).getValues();
  for (let i = vals.length - 1; i >= 0; i--) {
    if (vals[i][0] !== "" && vals[i][0] !== null && vals[i][0] !== undefined)
      return i + 1;
  }
  return 1;
}

/**
 * HELPER KEAMANAN: Sanitasi String untuk Mencegah Formula Injection & Batasi Panjang Teks (DoS Payload)
 * Jika string diawali =, +, -, @, sisipkan tanda kutip (') di depan agar diperlakukan sebagai teks murni
 */
function sanitizeText(val, maxLen = 200) {
  if (val === null || val === undefined) return "";
  let str = String(val).trim();
  // Batasi panjang karakter untuk mencegah pembengkakan sel/memori spreadsheet
  if (str.length > maxLen) {
    str = str.substring(0, maxLen);
  }
  // Cegah injeksi formula Excel / Google Sheets (=, +, -, @, \t, \r)
  if (/^[=+\-@\t\r]/.test(str)) {
    return "'" + str;
  }
  return str;
}

/**
 * HELPER KEAMANAN: Validasi dan Pembatasan Nilai Input
 */
function clampNumber(val, min, max, defaultVal = 0) {
  const num = Number(val);
  if (isNaN(num)) return defaultVal;
  return Math.min(Math.max(num, min), max);
}

/**
 * HELPER: Format Output JSON
 */
function jsonRes(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(
    ContentService.MimeType.JSON
  );
}

/**
 * SETUP SEKALI JALAN: Tambah kolom Bidang di Master_Proyek & Master_Pekerja,
 * lalu buat baris PIN per bidang (Sipil + ME) untuk tiap proyek yang sudah ada.
 *
 * Jalankan dari editor Apps Script: pilih fungsi siapkanBidang -> Run.
 * Aman dijalankan ulang: header & baris yang sudah ada tidak diduplikasi,
 * PIN yang sudah terisi tidak ditimpa.
 */
function siapkanBidang() {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  const out = [];

  // ---------- Master_Pekerja: kolom J = Bidang ----------
  const mPekerja = ss.getSheetByName(CONFIG.SHEET_MASTER);
  if (mPekerja) {
    const h = mPekerja.getRange(1, 1, 1, 10).getValues()[0].map(String);
    if (String(h[9] || "").trim() !== "Bidang") {
      mPekerja.getRange(1, 10).setValue("Bidang").setFontWeight("bold");
    }
    // Kolom Keahlian (C) harus menerima nilai Sipil DAN ME.
    // Tanpa ini, "Tukang"/"Kuli" ditolak validasi sheet -> simpan gagal.
    const KEAHLIAN_ALL = [
      "Kepala Tukang", "Tukang Batu", "Tukang Besi", "Tukang Kayu",
      "Tukang Plafon", "Tukang Cat", "Kenek", "Mandor", "Tukang", "Kuli",
    ];
    try {
      mPekerja
        .getRange(2, 3, Math.max(mPekerja.getLastRow() - 1, 1), 1)
        .setDataValidation(
          SpreadsheetApp.newDataValidation()
            .requireValueInList(KEAHLIAN_ALL, true)
            .setAllowInvalid(true)
            .build()
        );
      out.push("Master_Pekerja: validasi kolom Keahlian diperbarui (Sipil + ME).");
    } catch (e) {
      out.push("Master_Pekerja: gagal set validasi keahlian -> " + e.message);
    }
    // Log_Absensi: header kolom O = Bidang (riwayat membacanya langsung)
    const mLog = ss.getSheetByName(CONFIG.SHEET_LOG);
    if (mLog && mLog.getLastColumn() >= 14) {
      const hO = String(mLog.getRange(1, 15).getValue() || "").trim();
      if (!hO) mLog.getRange(1, 15).setValue("Bidang").setFontWeight("bold");
    }

    // Pekerja lama yang belum punya bidang dianggap Sipil
    const last = mPekerja.getLastRow();
    if (last > 1) {
      const rng = mPekerja.getRange(2, 10, last - 1, 1);
      const vals = rng.getValues();
      let diisi = 0;
      for (let i = 0; i < vals.length; i++) {
        if (!String(vals[i][0] || "").trim()) {
          vals[i][0] = "Sipil";
          diisi++;
        }
      }
      if (diisi) rng.setValues(vals);
      out.push(`Master_Pekerja: ${diisi} pekerja lama diset Sipil.`);
    }
  }

  // ---------- Master_Proyek: kolom E = Bidang ----------
  const mProyek = ss.getSheetByName(CONFIG.SHEET_PROYEK);
  if (!mProyek) return out.push("Master_Proyek tidak ditemukan.");

  const headerRowIdx = mProyek
    .getDataRange()
    .getValues()
    .findIndex((r) => r.some((c) => String(c).trim() === "Nama_Proyek"));
  if (headerRowIdx < 0) return out.push("Header Nama_Proyek tidak ditemukan.");

  const headerLebar = Math.max(mProyek.getLastColumn(), 5);
  const header = mProyek
    .getRange(headerRowIdx + 1, 1, 1, headerLebar)
    .getValues()[0]
    .map(String);
  const pinCol = Math.max(3, header.findIndex((c) => /pin/i.test(c))) + 1;

  let bidangCol = header.findIndex((c) => /bidang/i.test(c)) + 1;
  if (bidangCol < 1) {
    // Belum ada kolom Bidang. Pakai kolom kosong pertama (mulai E), tapi
    // lewati kolom F yang dipakai sebagai daftar referensi nama mandor.
    const semua = mProyek.getDataRange().getValues();
    bidangCol = headerLebar + 1;
    for (let c = 5; c <= headerLebar + 1; c++) {
      if (c === 6) continue;
      let kosong = true;
      for (let i = headerRowIdx; i < semua.length && kosong; i++) {
        if (String((semua[i] || [])[c - 1] || "").trim()) kosong = false;
      }
      if (kosong) { bidangCol = c; break; }
    }
    if (bidangCol === 6) bidangCol = 7;
    mProyek
      .getRange(headerRowIdx + 1, bidangCol)
      .setValue("Bidang")
      .setFontWeight("bold");
  }

  // Kumpulkan proyek unik + pelaksana
  const proyekList = [];
  const seen = {};
  const dataP = mProyek.getDataRange().getValues();
  for (let i = headerRowIdx + 1; i < dataP.length; i++) {
    const nama = String(dataP[i][0] || "").trim();
    if (!nama || seen[nama]) continue;
    seen[nama] = true;
    proyekList.push({ nama: nama, pelaksana: String(dataP[i][1] || "").trim() });
  }

  // Bidang yang sudah tercatat per proyek.
  // Baris proyek lama (dibuat sebelum ada kolom Bidang) dianggap SIPIL dan
  // diisi "Sipil" di tempat — PIN lamanya tetap dipakai, tidak dibuat ulang.
  const sudah = {};
  const barisPertama = {};
  let backfill = 0;
  for (let i = headerRowIdx + 1; i < dataP.length; i++) {
    const nama = String(dataP[i][0] || "").trim();
    if (!nama) continue;
    const bidRaw = String(dataP[i][bidangCol - 1] || "").trim();
    const valid = /^(sipil|m[\s\/\-.]*e|mekanikal)/i.test(bidRaw);
    let bid = valid ? normalizeBidang(bidRaw) : "";
    if (!bid && !barisPertama[nama]) {
      bid = "Sipil";
      mProyek.getRange(i + 1, bidangCol).setValue("Sipil");
      backfill++;
    }
    barisPertama[nama] = true;
    sudah[nama] = sudah[nama] || {};
    if (bid) sudah[nama][bid] = true;
  }
  if (backfill) out.push(`Master_Proyek: ${backfill} baris proyek lama diset Sipil.`);

  // PIN acak 4 digit, dijamin unik termasuk terhadap PIN yang baru dibuat di run ini
  const dipakaiPin = {};
  for (let i = headerRowIdx + 1; i < dataP.length; i++) {
    const p = String(dataP[i][pinCol - 1] || "").trim();
    if (p) dipakaiPin[p] = true;
  }
  const pinUnik = () => {
    let pin;
    do {
      pin = String(Math.floor(1000 + Math.random() * 9000));
    } while (dipakaiPin[pin]);
    dipakaiPin[pin] = true;
    return pin;
  };

  const tambah = [];
  proyekList.forEach((p) => {
    ["Sipil", "ME"].forEach((bid) => {
      if (sudah[p.nama] && sudah[p.nama][bid]) return;
      const pinBaru = pinUnik();
      const row = new Array(Math.max(bidangCol, pinCol)).fill("");
      row[0] = p.nama;
      row[1] = p.pelaksana || "-";
      row[2] = "Aktif";
      row[pinCol - 1] = pinBaru;
      row[bidangCol - 1] = bid;
      tambah.push({ row: row, info: `${p.nama} / ${bid} -> PIN ${pinBaru}` });
    });
  });

  if (tambah.length) {
    const startRow = mProyek.getLastRow() + 1;
    mProyek
      .getRange(startRow, 1, tambah.length, Math.max(bidangCol, pinCol))
      .setValues(tambah.map((t) => t.row));
    tambah.forEach((t) => out.push("Ditambah: " + t.info));
  } else {
    out.push("Semua proyek sudah punya baris Sipil & ME.");
  }

  return out.join("\n");
}
