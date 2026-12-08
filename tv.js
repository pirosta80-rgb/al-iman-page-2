const INTERVAL_SLIDE_MS = 15000; // Durasi tiap slide tampil sebelum berganti otomatis (15 detik)
const INTERVAL_RELOAD_MS = 900000; // Interval refresh ulang data CSV di latar belakang (15 menit)

const PRAYER_META = { // Data acuan estimasi waktu (WIB) dan keterangan singkat tiap waktu sholat (cadangan/fallback)
  SUBUH: { minutes: 4 * 60 + 5, jamEstimasi: "04.05 WIB", info: "Sholat Subuh Berjamaah" }, // Acuan Subuh
  DZUHUR: { minutes: 11 * 60 + 45, jamEstimasi: "11.45 WIB", info: "Sholat Dzuhur Berjamaah" }, // Acuan Dzuhur
  ASHAR: { minutes: 15 * 60 + 10, jamEstimasi: "15.10 WIB", info: "Sholat Ashar Berjamaah" }, // Acuan Ashar
  MAGHRIB: { minutes: 17 * 60 + 55, jamEstimasi: "17.55 WIB", info: "Sholat Maghrib Berjamaah" }, // Acuan Maghrib
  ISYA: { minutes: 19 * 60 + 8, jamEstimasi: "19.08 WIB", info: "Sholat Isya Berjamaah" }, // Acuan Isya
};

const elJam = document.getElementById("tv-jam"); // Elemen jam digital real-time
const elTanggal = document.getElementById("tv-tanggal"); // Elemen hari dan tanggal hari ini
const elRawatibBadge = document.getElementById("tv-rawatib-badge"); // Badge tanggal pada slide Rawatib
const elRawatibGrid = document.getElementById("tv-rawatib-grid"); // Wadah 5 kartu waktu sholat Rawatib
const elJumatBadge = document.getElementById("tv-jumat-badge"); // Badge tanggal pada slide Jum'at Terdekat
const elJumatCard = document.getElementById("tv-jumat-card"); // Wadah detail jadwal Sholat Jum'at Terdekat
const elSlideInfo = document.getElementById("tv-slide-info"); // Teks status slide aktif di footer
const elSyncInfo = document.getElementById("tv-sync-info"); // Teks informasi sumber & waktu update di footer

const slides = [ // Daftar slide yang dirotasikan secara bergantian
  {
    el: document.getElementById("slide-rawatib"), // Slide 1: Rawatib Hari Ini
    label: "Rawatib Hari Ini", // Label tampilan di footer
  },
  {
    el: document.getElementById("slide-jumat"), // Slide 2: Sholat Jum'at Terdekat
    label: "Sholat Jum'at Terdekat", // Label tampilan di footer
  },
];

let activeSlideIndex = 0; // Indeks slide yang sedang aktif (0 = Rawatib, 1 = Jum'at)
let cachedRawatibRows = []; // Menyimpan data Rawatib terakhir agar status waktu sholat tetap aktual

// ============================================================================
// >>> [FITUR SALDO KAS - ROTASI KE saldo.html] MULAI <<<
// Konfigurasi khusus perpindahan dari tv.html ke halaman terpisah saldo.html
// ============================================================================
const SALDO_PAGE_URL = "./saldo.html"; // Nama file halaman HTML khusus saldo kas
const SALDO_ROTATE_AFTER_JUMAT = true; // true = pindah ke saldo.html setelah slide Jum'at tampil sekali
const SALDO_ROTATE_DELAY_MS = 15000; // Waktu tunggu (ms) sebelum pindah ke saldo.html (15 detik)
let saldoRedirectTimer = null; // Penampung timer redirect agar tidak menumpuk
let slideIntervalTimer = null; // Penampung interval rotasi slide Rawatib <-> Jum'at
// ============================================================================
// >>> [FITUR SALDO KAS - ROTASI KE saldo.html] KONFIGURASI SELESAI <<<
// ============================================================================

function padZero(num) { // Menambahkan angka 0 di depan angka satuan (contoh: 5 -> "05")
  return String(num).padStart(2, "0"); // Format 2 digit dengan padding nol
}

function getTodayISO(dateObj = new Date()) { // Mengambil tanggal lokal dalam format YYYY-MM-DD
  const year = dateObj.getFullYear(); // Tahun 4 digit
  const month = padZero(dateObj.getMonth() + 1); // Bulan 01-12
  const day = padZero(dateObj.getDate()); // Tanggal 01-31
  return `${year}-${month}-${day}`; // Hasil YYYY-MM-DD
}

function getEffectiveRawatibISO(now = new Date()) { // Menentukan tanggal jadwal Rawatib: pindah ke besok saat waktu Isya sudah masuk
  const nowMinutes = now.getHours() * 60 + now.getMinutes(); // Total menit berjalan hari ini
  const isyaMinutes = PRAYER_META.ISYA ? PRAYER_META.ISYA.minutes : 19 * 60 + 8; // Batas menit masuk waktu Isya
  const isAfterIsya = nowMinutes >= isyaMinutes; // Cek apakah sudah masuk waktu Isya atau lebih malam

  const targetDate = new Date(now); // Salinan objek tanggal saat ini
  if (isAfterIsya) { // Jika waktu Isya sudah masuk, geser ke hari berikutnya
    targetDate.setDate(targetDate.getDate() + 1); // Tambah 1 hari
  }

  return {
    iso: getTodayISO(targetDate), // Tanggal target format YYYY-MM-DD
    isAfterIsya, // Penanda apakah pergeseran terjadi karena sudah masuk Isya
  };
}

function applyPrayerTimeFromCSV(prayerKey, timeStr) { // Memperbarui minutes dan jamEstimasi di PRAYER_META dari string "HH:MM"
  if (!PRAYER_META[prayerKey] || !timeStr) return; // Lewati jika kunci atau nilai jam kosong
  const match = String(timeStr).trim().match(/^(\d{1,2})[:.](\d{2})$/); // Dukung pemisah ":" atau "."
  if (!match) return; // Abaikan jika format jam tidak valid

  const hh = Number(match[1]); // Jam (0-23)
  const mm = Number(match[2]); // Menit (0-59)
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return; // Validasi rentang waktu

  PRAYER_META[prayerKey].minutes = hh * 60 + mm; // Perbarui total menit sejak tengah malam
  PRAYER_META[prayerKey].jamEstimasi = `${padZero(hh)}.${padZero(mm)} WIB`; // Perbarui teks jam tampil
}

function syncPrayerMetaWithRows(timeRows) { // Mencocokkan baris tanggal hari ini atau "default" ke PRAYER_META
  if (!Array.isArray(timeRows) || !timeRows.length) return; // Tidak ada baris waktu sholat

  const todayISO = getTodayISO(); // Tanggal hari ini (YYYY-MM-DD)
  const targetRow =
    timeRows.find((r) => String(r.tanggal || "").trim() === todayISO) ||
    timeRows.find((r) => String(r.tanggal || "").trim().toLowerCase() === "default"); // Fallback ke baris default

  if (!targetRow) return; // Tidak ditemukan baris yang cocok

  applyPrayerTimeFromCSV("SUBUH", targetRow.subuh); // Update Subuh
  applyPrayerTimeFromCSV("DZUHUR", targetRow.dzuhur); // Update Dzuhur
  applyPrayerTimeFromCSV("ASHAR", targetRow.ashar); // Update Ashar
  applyPrayerTimeFromCSV("MAGHRIB", targetRow.maghrib); // Update Maghrib
  applyPrayerTimeFromCSV("ISYA", targetRow.isya); // Update Isya
}

function getPrayerStatusInfo(prayerName, nowMinutes, isToday) { // Mengembalikan teks status & kelas warna badge
  if (!isToday) { // Jika tanggal yang tampil bukan tepat hari ini (atau sudah bergeser ke hari berikutnya)
    return { text: "Terjadwal", cssClass: "status-upcoming" }; // Gunakan warna hijau standar
  }

  const meta = PRAYER_META[prayerName]; // Ambil data acuan waktu sholat
  if (!meta) { // Fallback jika nama waktu tidak terdaftar
    return { text: "Jadwal Aktif", cssClass: "status-upcoming" }; // Default hijau
  }

  const diff = nowMinutes - meta.minutes; // Selisih menit: positif berarti sudah lewat acuan

  if (diff > 45) { // Sudah lewat lebih dari 45 menit dari waktu acuan
    return { text: "Telah Berlalu", cssClass: "status-passed" }; // Badge merah untuk waktu yang telah berlalu
  }

  if (Math.abs(diff) <= 45) { // Dalam rentang ±45 menit dari waktu sholat
    return { text: "Mendekati / Berjalan", cssClass: "status-active" }; // Badge kuning/amber untuk waktu aktif/mendekati
  }

  return { text: "Menunggu Waktu", cssClass: "status-upcoming" }; // Badge hijau untuk waktu yang belum tiba
}

function updateClock() { // Memperbarui jam, tanggal, dan status waktu sholat secara berkala
  const now = new Date(); // Ambil waktu saat ini
  const jamStr = `${padZero(now.getHours())}:${padZero(now.getMinutes())}:${padZero(now.getSeconds())}`; // Format HH:MM:SS
  const tglStr = now.toLocaleDateString("id-ID", { // Format tanggal Indonesia
    weekday: "long", // Nama hari penuh
    day: "numeric", // Tanggal angka
    month: "long", // Nama bulan penuh
    year: "numeric", // Tahun penuh
  });

  if (elJam) elJam.textContent = jamStr; // Tampilkan jam ke header
  if (elTanggal) elTanggal.textContent = tglStr; // Tampilkan tanggal ke header

  if (cachedRawatibRows.length > 0 && now.getSeconds() === 0) { // Segarkan status & pergantian jadwal Isya tiap ganti menit
    renderRawatib(cachedRawatibRows); // Render ulang dengan acuan waktu terbaru
  }
}

function parseCSV(csvText) { // Mengubah teks CSV menjadi array of object berdasarkan baris header pertama
  const lines = csvText // Mulai dari teks mentah CSV
    .replace(/\r\n/g, "\n") // Normalisasi CRLF Windows ke LF
    .replace(/\r/g, "\n") // Normalisasi CR ke LF
    .split("\n") // Pisahkan per baris
    .map((line) => line.trim()) // Hapus spasi di ujung baris
    .filter((line) => line.length > 0); // Abaikan baris kosong

  if (lines.length < 2) return []; // Kembalikan array kosong jika tidak ada baris data

  const splitRow = (rowStr) => { // Memecah satu baris CSV dengan dukungan tanda kutip ganda ("...")
    const result = []; // Menampung nilai tiap kolom
    let current = ""; // Penampung karakter kolom aktif
    let inQuotes = false; // Status apakah posisi sedang di dalam tanda kutip

    for (let i = 0; i < rowStr.length; i++) { // Iterasi setiap karakter
      const ch = rowStr[i]; // Karakter saat ini
      const nextCh = rowStr[i + 1]; // Karakter berikutnya

      if (ch === '"' && inQuotes && nextCh === '"') { // Escaped quote ("") di dalam kutip
        current += '"'; // Tambahkan kutip literal
        i++; // Lompati karakter kutip kedua
      } else if (ch === '"') { // Tanda kutip pembuka atau penutup
        inQuotes = !inQuotes; // Toggle status inQuotes
      } else if (ch === "," && !inQuotes) { // Koma di luar kutip menandakan batas kolom
        result.push(current.trim()); // Simpan kolom
        current = ""; // Reset kolom berikutnya
      } else { // Karakter biasa (termasuk koma di dalam kutip)
        current += ch; // Rangkai ke kolom aktif
      }
    }
    result.push(current.trim()); // Simpan kolom terakhir
    return result; // Kembalikan array kolom
  };

  const headers = splitRow(lines[0]).map((h) => h.replace(/^\uFEFF/, "").trim().toLowerCase()); // Ambil header baris 1, bersihkan BOM & samakan huruf kecil
  const rows = []; // Penampung baris data

  for (let i = 1; i < lines.length; i++) { // Proses mulai baris ke-2
    const values = splitRow(lines[i]); // Pecah nilai kolom
    const obj = {}; // Object untuk satu baris
    headers.forEach((header, idx) => { // Petakan header ke nilai kolom
      obj[header] = values[idx] !== undefined ? values[idx] : ""; // Default string kosong jika kurang kolom
    });
    rows.push(obj); // Tambahkan ke daftar baris
  }

  return rows; // Kembalikan hasil parsing
}

async function fetchCSV(filename) { // Mengambil file CSV tanpa cache lama menggunakan parameter timestamp
  const cacheBuster = `v=${Date.now()}`; // Timestamp unik untuk cache busting
  const sep = filename.includes("?") ? "&" : "?"; // Tentukan pemisah query string
  const response = await fetch(`${filename}${sep}${cacheBuster}`, { cache: "no-store" }); // Request tanpa cache browser
  if (!response.ok) { // Cek status HTTP sukses
    throw new Error(`Gagal memuat ${filename} (status ${response.status})`); // Lempar error jika gagal
  }
  return await response.text(); // Kembalikan isi CSV sebagai teks
}

function renderRawatib(rows) { // Merender 5 kartu waktu sholat Rawatib dengan proporsi isi lengkap
  if (!elRawatibGrid || !elRawatibBadge) return; // Pastikan elemen tersedia

  if (!rows.length) { // Jika CSV kosong
    elRawatibBadge.textContent = "Data Kosong"; // Update badge
    elRawatibGrid.innerHTML = `<p class="tv-loading">Belum ada data pada jadwal-rawatib.csv</p>`; // Pesan kosong
    return; // Hentikan eksekusi
  }

  const now = new Date(); // Waktu lokal saat ini
  const todayISO = getTodayISO(now); // Tanggal kalender hari ini (YYYY-MM-DD)
  const effective = getEffectiveRawatibISO(now); // Tanggal jadwal efektif (bergeser ke besok sejak masuk Isya)
  const targetISO = effective.iso; // Tanggal target pencarian di CSV

  let targetRow = rows.find((r) => String(r.tanggal || "").trim() === targetISO); // Cari baris sesuai tanggal efektif
  let isExactToday = !effective.isAfterIsya && Boolean(targetRow); // Hitung status jam sholat berjalan hanya jika masih hari ini sebelum Isya

  if (!targetRow) { // Jika tanggal target tidak ditemukan pada CSV
    targetRow = rows.find((r) => String(r.tanggal || "").trim() >= targetISO) || rows[0]; // Ambil jadwal terdekat atau baris pertama
    isExactToday = String(targetRow.tanggal || "").trim() === todayISO && !effective.isAfterIsya; // Cek ulang apakah tepat hari ini
  }

  const labelTgl = targetRow.hari || targetRow.tanggal; // Label hari/tanggal
  if (effective.isAfterIsya && String(targetRow.tanggal || "").trim() !== todayISO) { // Jika sudah masuk Isya dan tampil jadwal hari berikutnya
    elRawatibBadge.textContent = `Jadwal Petugas Rawatib  • ${labelTgl}`; // Informasi jelas bahwa jadwal sudah berganti ke hari berikutnya
  } else {
    elRawatibBadge.textContent = isExactToday ? `Hari : • ${labelTgl}` : `Jadwal: ${labelTgl}`; // Set teks badge normal
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes(); // Total menit sejak tengah malam

  const daftarWaktu = [ // Daftar 5 waktu sholat sesuai nama kolom CSV
    { nama: "SUBUH", imam: targetRow.subuh_imam, muadzin: targetRow.subuh_muadzin }, // Subuh
    { nama: "DZUHUR", imam: targetRow.dzuhur_imam, muadzin: targetRow.dzuhur_muadzin }, // Dzuhur
    { nama: "ASHAR", imam: targetRow.ashar_imam, muadzin: targetRow.ashar_muadzin }, // Ashar
    { nama: "MAGHRIB", imam: targetRow.maghrib_imam, muadzin: targetRow.maghrib_muadzin }, // Maghrib
    { nama: "ISYA", imam: targetRow.isya_imam, muadzin: targetRow.isya_muadzin }, // Isya
  ];

  elRawatibGrid.innerHTML = daftarWaktu // Bangun HTML 5 kartu yang terisi seimbang dari atas ke bawah
    .map((w) => { // Proses tiap slot waktu sholat
      const meta = PRAYER_META[w.nama] || { jamEstimasi: "-", info: "Sholat Berjamaah" }; // Metadata waktu sholat
      const status = getPrayerStatusInfo(w.nama, nowMinutes, isExactToday); // Info teks dan kelas warna badge
      const isPassedCard = status.cssClass === "status-passed"; // Penanda apakah waktu sholat sudah berlalu

      return `
        <div class="waktu-card ${isPassedCard ? "is-passed" : ""}">
          <div class="waktu-top">
            <div class="waktu-nama">${w.nama}</div>
            <div class="waktu-estimasi">Estimasi: ${meta.jamEstimasi}</div>
          </div>

          <div class="petugas-block">
            <div class="petugas-item">
              <div class="petugas-label">Imam</div>
              <div class="petugas-nama">${w.imam || "-"}</div>
            </div>
            <div class="petugas-divider"></div>
            <div class="petugas-item">
              <div class="petugas-label">Muadzin</div>
              <div class="petugas-nama">${w.muadzin || "-"}</div>
            </div>
          </div>

          <div class="waktu-footer">
            <div class="waktu-catatan">${meta.info}</div>
            <span class="waktu-status ${status.cssClass}">${status.text}</span>
          </div>
        </div>
      `;
    })
    .join(""); // Gabungkan menjadi satu string HTML
}

function renderJumat(rows) { // Merender jadwal Sholat Jum'at terdekat dari tanggal hari ini
  if (!elJumatCard || !elJumatBadge) return; // Pastikan elemen tersedia

  if (!rows.length) { // Jika CSV Jum'at kosong
    elJumatBadge.textContent = "Data Kosong"; // Update badge
    elJumatCard.innerHTML = `<p class="tv-loading">Belum ada data pada jadwal-jumat.csv</p>`; // Pesan kosong
    return; // Hentikan eksekusi
  }

  const todayISO = getTodayISO(); // Tanggal hari ini (YYYY-MM-DD)
  const sorted = [...rows].sort((a, b) => String(a.tanggal).localeCompare(String(b.tanggal))); // Urutkan tanggal naik
  const upcoming = sorted.find((r) => r.tanggal >= todayISO) || sorted[sorted.length - 1]; // Ambil Jum'at terdekat atau terakhir

  elJumatBadge.textContent = upcoming.label_tanggal || upcoming.tanggal; // Tampilkan label tanggal pada badge

  elJumatCard.innerHTML = `
    <div class="jumat-row">
      <div class="jumat-label">Hari / Tanggal</div>
      <div class="jumat-value">${upcoming.label_tanggal || upcoming.tanggal || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Khatib</div>
      <div class="jumat-value">${upcoming.khatib || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Imam</div>
      <div class="jumat-value">${upcoming.imam || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Muadzin</div>
      <div class="jumat-value">${upcoming.muadzin || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Catatan</div>
      <div class="jumat-value">${upcoming.catatan || "-"}</div>
    </div>
  `; // Render detail petugas Jum'at ke kartu
}

// ============================================================================
// >>> [FITUR SALDO KAS - ROTASI KE saldo.html] FUNGSI MULAI <<<
// Menjadwalkan dan menjalankan perpindahan otomatis ke saldo.html
// ============================================================================
function goToSaldoPage() { // Mengalihkan halaman browser ke saldo.html dengan cache-buster
  if (slideIntervalTimer) {
    clearInterval(slideIntervalTimer);
    slideIntervalTimer = null;
  }
  if (saldoRedirectTimer) {
    clearTimeout(saldoRedirectTimer);
    saldoRedirectTimer = null;
  }
  const sep = SALDO_PAGE_URL.includes("?") ? "&" : "?"; // Tentukan pemisah parameter query
  window.location.replace(`${SALDO_PAGE_URL}${sep}v=${Date.now()}`); // Pindah langsung tanpa menyisakan history slide lama
}

function scheduleSaldoRotation() { // Menjadwalkan pindah ke saldo.html setelah slide Jum'at tampil penuh
  if (!SALDO_ROTATE_AFTER_JUMAT) return; // Lewati jika rotasi ke saldo dinonaktifkan
  if (slideIntervalTimer) { // Hentikan rotasi balik ke Rawatib saat slide Jum'at sedang berjalan menuju saldo.html
    clearInterval(slideIntervalTimer);
    slideIntervalTimer = null;
  }
  if (saldoRedirectTimer) clearTimeout(saldoRedirectTimer); // Bersihkan timer lama jika ada
  saldoRedirectTimer = setTimeout(goToSaldoPage, SALDO_ROTATE_DELAY_MS); // Jadwalkan perpindahan ke saldo.html
}
// ============================================================================
// >>> [FITUR SALDO KAS - ROTASI KE saldo.html] FUNGSI SELESAI <<<
// ============================================================================

function switchSlide() { // Mengganti slide aktif secara bergantian antara Rawatib dan Sholat Jum'at
  activeSlideIndex = (activeSlideIndex + 1) % slides.length; // Pindah ke slide berikutnya lalu kembali ke awal

  slides.forEach((s, idx) => { // Perbarui kelas aktif pada setiap slide
    if (!s.el) return; // Lewati jika elemen slide tidak ada
    s.el.classList.toggle("is-active", idx === activeSlideIndex); // Aktifkan hanya slide terpilih
  });

  const currentSlide = slides[activeSlideIndex]; // Slide yang sedang aktif
  if (elSlideInfo && currentSlide) { // Perbarui keterangan mode slide di footer
    elSlideInfo.textContent = `Mode Otomatis: ${currentSlide.label} (berganti tiap ${INTERVAL_SLIDE_MS / 1000} detik)`; // Info slide & durasi
  }

  // >>> [FITUR SALDO KAS - ROTASI KE saldo.html] TRIGGER SAAT MASUK SLIDE JUM'AT <<<
  if (activeSlideIndex === 1) { // Indeks 1 = Sholat Jum'at Terdekat (setelah Rawatib tampil dulu)
    scheduleSaldoRotation(); // Jadwalkan pindah ke saldo.html setelah 15 detik di slide Jum'at
  }
}

async function loadSchedules() { // Memuat dan merender ketiga file CSV
  let waktuSholatLoaded = false; // Penanda apakah jadwal-waktu-sholat.csv berhasil dimuat

  try { // Coba muat jadwal-waktu-sholat.csv terlebih dahulu agar PRAYER_META terbarui sebelum render Rawatib
    const waktuSholatText = await fetchCSV("jadwal-waktu-sholat.csv"); // Baca CSV jam waktu sholat
    const waktuSholatRows = parseCSV(waktuSholatText); // Parse CSV jam waktu sholat
    syncPrayerMetaWithRows(waktuSholatRows); // Perbarui PRAYER_META sesuai tanggal hari ini / default
    waktuSholatLoaded = true; // Tandai berhasil dimuat
  } catch (err) { // Jika jadwal-waktu-sholat.csv belum ada atau gagal diakses, tetap pakai PRAYER_META bawaan
    console.warn("Memakai acuan PRAYER_META bawaan:", err.message); // Log peringatan non-fatal
  }

  try { // Coba ambil jadwal-rawatib.csv dan jadwal-jumat.csv secara paralel
    const [rawatibText, jumatText] = await Promise.all([ // Fetch paralel
      fetchCSV("jadwal-rawatib.csv"), // Baca CSV Rawatib
      fetchCSV("jadwal-jumat.csv"), // Baca CSV Jum'at
    ]);

    const rawatibRows = parseCSV(rawatibText); // Parse CSV Rawatib
    const jumatRows = parseCSV(jumatText); // Parse CSV Jum'at

    cachedRawatibRows = rawatibRows; // Simpan cache data Rawatib di memori

    renderRawatib(rawatibRows); // Tampilkan jadwal Rawatib dengan jam acuan terbaru
    renderJumat(jumatRows); // Tampilkan jadwal Jum'at terdekat

    const now = new Date(); // Waktu sinkronisasi terakhir
    if (elSyncInfo) { // Perbarui informasi sinkronisasi di footer
      const sumberInfo = waktuSholatLoaded
        ? "jadwal-rawatib.csv, jadwal-jumat.csv & jadwal-waktu-sholat.csv"
        : "jadwal-rawatib.csv & jadwal-jumat.csv"; // Sesuaikan label sumber jika CSV waktu sholat memakai fallback
      elSyncInfo.textContent = `Sumber: ${sumberInfo} • Update: ${padZero(now.getHours())}:${padZero(now.getMinutes())}:${padZero(now.getSeconds())}`; // Tampilkan jam update
    }
  } catch (err) { // Tangani error jika file tidak ditemukan atau gagal diakses
    console.error(err); // Cetak error ke Console browser
    if (elRawatibGrid) { // Tampilkan pesan error pada area Rawatib
      elRawatibGrid.innerHTML = `<p class="tv-loading">Gagal memuat jadwal-rawatib.csv. Pastikan server lokal aktif dan file tersedia.</p>`; // Pesan error
    }
    if (elJumatCard) { // Tampilkan pesan error pada area Jum'at
      elJumatCard.innerHTML = `<p class="tv-loading">Gagal memuat jadwal-jumat.csv. Pastikan server lokal aktif dan file tersedia.</p>`; // Pesan error
    }
  }
}

function initTV() { // Inisialisasi tampilan TV saat halaman siap
  updateClock(); // Tampilkan jam langsung tanpa jeda 1 detik pertama
  setInterval(updateClock, 1000); // Perbarui jam setiap 1 detik

  loadSchedules(); // Muat data CSV saat pertama kali dibuka
  setInterval(loadSchedules, INTERVAL_RELOAD_MS); // Muat ulang CSV secara berkala

  if (elSlideInfo && slides[activeSlideIndex]) { // Set informasi awal slide di footer
    elSlideInfo.textContent = `Mode Otomatis: ${slides[activeSlideIndex].label} (berganti tiap ${INTERVAL_SLIDE_MS / 1000} detik)`; // Info awal
  }

  if (slideIntervalTimer) clearInterval(slideIntervalTimer);
  slideIntervalTimer = setInterval(switchSlide, INTERVAL_SLIDE_MS); // Jalankan rotasi slide otomatis
}

document.addEventListener("DOMContentLoaded", initTV); // Jalankan initTV setelah DOM siap