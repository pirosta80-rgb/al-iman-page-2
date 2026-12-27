const INTERVAL_SLIDE_MS = 15000; // Durasi tiap slide tampil sebelum berganti otomatis (15 detik)
const INTERVAL_RELOAD_MS = 900000; // Interval refresh ulang data CSV di latar belakang (15 menit)
const FETCH_TIMEOUT_MS = 4500; // Batas waktu tunggu per permintaan CSV agar tidak menggantung lama
const JUMAT_SWITCH_HOUR = 13; // Batas jam pada hari Jum'at (13:00) untuk pindah ke jadwal Jum'at berikutnya

const CACHE_KEYS = { // Kunci penyimpanan cache lokal di browser/webview TV
  rawatib: "tv_cache_rawatib_v1",
  jumat: "tv_cache_jumat_v1",
  waktuSholat: "tv_cache_waktu_sholat_v1",
};

const PRAYER_META = { // Data acuan estimasi waktu (WIB) dan keterangan singkat tiap waktu sholat (cadangan/fallback)
  SUBUH: { minutes: 4 * 60 + 5, jamEstimasi: "04.05 WIB", info: "Sholat Subuh Berjamaah" },
  DZUHUR: { minutes: 11 * 60 + 45, jamEstimasi: "11.45 WIB", info: "Sholat Dzuhur Berjamaah" },
  ASHAR: { minutes: 15 * 60 + 10, jamEstimasi: "15.10 WIB", info: "Sholat Ashar Berjamaah" },
  MAGHRIB: { minutes: 17 * 60 + 55, jamEstimasi: "17.55 WIB", info: "Sholat Maghrib Berjamaah" },
  ISYA: { minutes: 19 * 60 + 8, jamEstimasi: "19.08 WIB", info: "Sholat Isya Berjamaah" },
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
    label: "Rawatib Hari Ini",
  },
  {
    el: document.getElementById("slide-jumat"), // Slide 2: Sholat Jum'at Terdekat
    label: "Sholat Jum'at Terdekat",
  },
];

let activeSlideIndex = 0; // Indeks slide yang sedang aktif (0 = Rawatib, 1 = Jum'at)
let cachedRawatibRows = []; // Menyimpan data Rawatib terakhir agar status waktu sholat tetap aktual
let cachedJumatRows = []; // Menyimpan data Jum'at terakhir agar tampilan bisa ikut disegarkan saat melewati jam 13:00

const SALDO_PAGE_URL = "./saldo.html"; // Nama file halaman HTML khusus saldo kas
const SALDO_ROTATE_AFTER_JUMAT = true; // true = pindah ke saldo.html setelah slide Jum'at tampil sekali
const SALDO_ROTATE_DELAY_MS = 15000; // Waktu tunggu (ms) sebelum pindah ke saldo.html (15 detik)
let saldoRedirectTimer = null; // Penampung timer redirect agar tidak menumpuk
let slideIntervalTimer = null; // Penampung interval rotasi slide Rawatib <-> Jum'at

function padZero(num) { // Menambahkan angka 0 di depan angka satuan (contoh: 5 -> "05")
  return String(num).padStart(2, "0");
}

function getTodayISO(dateObj = new Date()) { // Mengambil tanggal lokal dalam format YYYY-MM-DD
  const year = dateObj.getFullYear();
  const month = padZero(dateObj.getMonth() + 1);
  const day = padZero(dateObj.getDate());
  return `${year}-${month}-${day}`;
}

function getEffectiveJumatISO(now = new Date()) { // Menentukan tanggal acuan Jum'at: geser ke besok jika hari Jum'at sudah lewat jam 13:00
  const targetDate = new Date(now);
  if (now.getDay() === 5 && now.getHours() >= JUMAT_SWITCH_HOUR) {
    targetDate.setDate(targetDate.getDate() + 1);
  }
  return getTodayISO(targetDate);
}

function getEffectiveRawatibISO(now = new Date()) { // Menentukan tanggal jadwal Rawatib: pindah ke besok saat waktu Isya sudah masuk
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const isyaMinutes = PRAYER_META.ISYA ? PRAYER_META.ISYA.minutes : 19 * 60 + 8;
  const isAfterIsya = nowMinutes >= isyaMinutes;

  const targetDate = new Date(now);
  if (isAfterIsya) {
    targetDate.setDate(targetDate.getDate() + 1);
  }

  return {
    iso: getTodayISO(targetDate),
    isAfterIsya,
  };
}

function applyPrayerTimeFromCSV(prayerKey, timeStr) { // Memperbarui minutes dan jamEstimasi di PRAYER_META dari string "HH:MM"
  if (!PRAYER_META[prayerKey] || !timeStr) return;
  const match = String(timeStr).trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!match) return;

  const hh = Number(match[1]);
  const mm = Number(match[2]);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return;

  PRAYER_META[prayerKey].minutes = hh * 60 + mm;
  PRAYER_META[prayerKey].jamEstimasi = `${padZero(hh)}.${padZero(mm)} WIB`;
}

function syncPrayerMetaWithRows(timeRows) { // Mencocokkan baris tanggal hari ini atau "default" ke PRAYER_META
  if (!Array.isArray(timeRows) || !timeRows.length) return;

  const todayISO = getTodayISO();
  const targetRow =
    timeRows.find((r) => String(r.tanggal || "").trim() === todayISO) ||
    timeRows.find((r) => String(r.tanggal || "").trim().toLowerCase() === "default");

  if (!targetRow) return;

  applyPrayerTimeFromCSV("SUBUH", targetRow.subuh);
  applyPrayerTimeFromCSV("DZUHUR", targetRow.dzuhur);
  applyPrayerTimeFromCSV("ASHAR", targetRow.ashar);
  applyPrayerTimeFromCSV("MAGHRIB", targetRow.maghrib);
  applyPrayerTimeFromCSV("ISYA", targetRow.isya);
}

function getPrayerStatusInfo(prayerName, nowMinutes, isToday) { // Mengembalikan teks status & kelas warna badge
  if (!isToday) {
    return { text: "Terjadwal", cssClass: "status-upcoming" };
  }

  const meta = PRAYER_META[prayerName];
  if (!meta) {
    return { text: "Jadwal Aktif", cssClass: "status-upcoming" };
  }

  const diff = nowMinutes - meta.minutes;

  if (diff > 45) {
    return { text: "Telah Berlalu", cssClass: "status-passed" };
  }

  if (Math.abs(diff) <= 45) {
    return { text: "Mendekati / Berjalan", cssClass: "status-active" };
  }

  return { text: "Menunggu Waktu", cssClass: "status-upcoming" };
}

function formatHariIndonesia(dateObj = new Date()) { // Menyeragamkan nama hari sesuai format DKM (Ahad & Jum'at)
  const raw = dateObj.toLocaleDateString("id-ID", { weekday: "long" });
  return raw
    .replace(/^Minggu$/i, "Ahad")
    .replace(/^Jumat$/i, "Jum'at");
}

function updateClock() { // Memperbarui jam, tanggal, dan status jadwal secara berkala
  const now = new Date();
  const jamStr = `${padZero(now.getHours())}:${padZero(now.getMinutes())}:${padZero(now.getSeconds())}`;
  const hariStr = formatHariIndonesia(now);
  const tglTanpaHari = now.toLocaleDateString("id-ID", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });
  const tglStr = `${hariStr}, ${tglTanpaHari}`;

  if (elJam) elJam.textContent = jamStr;
  if (elTanggal) elTanggal.textContent = tglStr;

  if (now.getSeconds() === 0) {
    if (cachedRawatibRows.length > 0) {
      renderRawatib(cachedRawatibRows);
    }
    if (cachedJumatRows.length > 0 && now.getDay() === 5 && now.getHours() >= JUMAT_SWITCH_HOUR) {
      renderJumat(cachedJumatRows);
    }
  }
}

function parseCSV(csvText) { // Mengubah teks CSV menjadi array of object dengan dukungan tanda kutip ganda
  const lines = String(csvText || "")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (lines.length < 2) return [];

  const splitRow = (rowStr) => {
    const result = [];
    let current = "";
    let inQuotes = false;

    for (let i = 0; i < rowStr.length; i++) {
      const ch = rowStr[i];
      const nextCh = rowStr[i + 1];

      if (ch === '"' && inQuotes && nextCh === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = !inQuotes;
      } else if (ch === "," && !inQuotes) {
        result.push(current.trim());
        current = "";
      } else {
        current += ch;
      }
    }
    result.push(current.trim());
    return result;
  };

  const headers = splitRow(lines[0]).map((h) => h.replace(/^\uFEFF/, "").trim().toLowerCase());
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const values = splitRow(lines[i]);
    const obj = {};
    headers.forEach((header, idx) => {
      obj[header] = values[idx] !== undefined ? values[idx] : "";
    });
    rows.push(obj);
  }

  return rows;
}

async function fetchCSV(filename) { // Mengambil file CSV tanpa cache lama dengan batas waktu agar cepat pulih bila lambat
  const cacheBuster = `v=${Date.now()}`;
  const sep = filename.includes("?") ? "&" : "?";
  const fetchOptions = { cache: "no-store" };

  if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
    fetchOptions.signal = AbortSignal.timeout(FETCH_TIMEOUT_MS);
  }

  const response = await fetch(`${filename}${sep}${cacheBuster}`, fetchOptions);
  if (!response.ok) {
    throw new Error(`Gagal memuat ${filename} (status ${response.status})`);
  }
  return await response.text();
}

function readCache(key) { // Membaca data cache JSON dari localStorage secara aman
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch (err) {
    return null;
  }
}

function writeCache(key, data) { // Menyimpan data JSON ke localStorage secara aman
  try {
    localStorage.setItem(key, JSON.stringify(data));
  } catch (err) {
    // Abaikan jika penyimpanan penuh atau dibatasi
  }
}

function renderRawatib(rows) { // Merender 5 kartu waktu sholat Rawatib dengan proporsi isi lengkap
  if (!elRawatibGrid || !elRawatibBadge) return;

  const validRows = Array.isArray(rows) ? rows : [];
  if (!validRows.length) {
    elRawatibBadge.textContent = "Data Kosong";
    elRawatibGrid.innerHTML = `<p class="tv-loading">Belum ada data pada jadwal-rawatib.csv</p>`;
    return;
  }

  const now = new Date();
  const todayISO = getTodayISO(now);
  const effective = getEffectiveRawatibISO(now);
  const targetISO = effective.iso;

  let targetRow = validRows.find((r) => String(r.tanggal || "").trim() === targetISO);
  let isExactToday = !effective.isAfterIsya && Boolean(targetRow);

  if (!targetRow) {
    targetRow = validRows.find((r) => String(r.tanggal || "").trim() >= targetISO) || validRows[0];
    isExactToday = String(targetRow.tanggal || "").trim() === todayISO && !effective.isAfterIsya;
  }

  const labelTgl = targetRow.hari || targetRow.tanggal;
  if (effective.isAfterIsya && String(targetRow.tanggal || "").trim() !== todayISO) {
    elRawatibBadge.textContent = `Jadwal Petugas Rawatib  • ${labelTgl}`;
  } else {
    elRawatibBadge.textContent = isExactToday ? `Hari : • ${labelTgl}` : `Jadwal: ${labelTgl}`;
  }

  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const daftarWaktu = [
    { nama: "SUBUH", imam: targetRow.subuh_imam, muadzin: targetRow.subuh_muadzin },
    { nama: "DZUHUR", imam: targetRow.dzuhur_imam, muadzin: targetRow.dzuhur_muadzin },
    { nama: "ASHAR", imam: targetRow.ashar_imam, muadzin: targetRow.ashar_muadzin },
    { nama: "MAGHRIB", imam: targetRow.maghrib_imam, muadzin: targetRow.maghrib_muadzin },
    { nama: "ISYA", imam: targetRow.isya_imam, muadzin: targetRow.isya_muadzin },
  ];

  elRawatibGrid.innerHTML = daftarWaktu
    .map((w) => {
      const meta = PRAYER_META[w.nama] || { jamEstimasi: "-", info: "Sholat Berjamaah" };
      const status = getPrayerStatusInfo(w.nama, nowMinutes, isExactToday);
      const isPassedCard = status.cssClass === "status-passed";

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
    .join("");
}

function renderJumat(rows) { // Merender jadwal Sholat Jum'at terdekat (bergeser ke Jum'at depan setelah jam 13:00 hari Jum'at)
  if (!elJumatCard || !elJumatBadge) return;

  const validRows = (Array.isArray(rows) ? rows : []).filter(
    (r) => String(r.tanggal || "").trim() !== ""
  );

  if (!validRows.length) {
    elJumatBadge.textContent = "Data Kosong";
    elJumatCard.innerHTML = `<p class="tv-loading">Belum ada data valid pada jadwal-jumat.csv</p>`;
    return;
  }

  const refISO = getEffectiveJumatISO(new Date());
  const sorted = [...validRows].sort((a, b) =>
    String(a.tanggal).trim().localeCompare(String(b.tanggal).trim())
  );
  const upcoming =
    sorted.find((r) => String(r.tanggal).trim() >= refISO) || sorted[sorted.length - 1];

  const labelTgl = String(upcoming.label_tanggal || upcoming.tanggal || "-").trim();
  elJumatBadge.textContent = labelTgl;

  elJumatCard.innerHTML = `
    <div class="jumat-row">
      <div class="jumat-label">Hari / Tanggal</div>
      <div class="jumat-value">${labelTgl}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Khatib</div>
      <div class="jumat-value">${String(upcoming.khatib || "-").trim() || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Imam</div>
      <div class="jumat-value">${String(upcoming.imam || "-").trim() || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Muadzin</div>
      <div class="jumat-value">${String(upcoming.muadzin || "-").trim() || "-"}</div>
    </div>
    <div class="jumat-row">
      <div class="jumat-label">Catatan</div>
      <div class="jumat-value">${String(upcoming.catatan || "-").trim() || "-"}</div>
    </div>
  `;
}

function goToSaldoPage() { // Mengalihkan halaman browser ke saldo.html dengan cache-buster
  if (slideIntervalTimer) {
    clearInterval(slideIntervalTimer);
    slideIntervalTimer = null;
  }
  if (saldoRedirectTimer) {
    clearTimeout(saldoRedirectTimer);
    saldoRedirectTimer = null;
  }
  const sep = SALDO_PAGE_URL.includes("?") ? "&" : "?";
  window.location.replace(`${SALDO_PAGE_URL}${sep}v=${Date.now()}`);
}

function scheduleSaldoRotation() { // Menjadwalkan pindah ke saldo.html setelah slide Jum'at tampil penuh
  if (!SALDO_ROTATE_AFTER_JUMAT) return;
  if (slideIntervalTimer) {
    clearInterval(slideIntervalTimer);
    slideIntervalTimer = null;
  }
  if (saldoRedirectTimer) clearTimeout(saldoRedirectTimer);
  saldoRedirectTimer = setTimeout(goToSaldoPage, SALDO_ROTATE_DELAY_MS);
}

function switchSlide() { // Mengganti slide aktif secara bergantian antara Rawatib dan Sholat Jum'at
  activeSlideIndex = (activeSlideIndex + 1) % slides.length;

  slides.forEach((s, idx) => {
    if (!s.el) return;
    s.el.classList.toggle("is-active", idx === activeSlideIndex);
  });

  const currentSlide = slides[activeSlideIndex];
  if (elSlideInfo && currentSlide) {
    elSlideInfo.textContent = `Mode Otomatis: ${currentSlide.label} (berganti tiap ${INTERVAL_SLIDE_MS / 1000} detik)`;
  }

  if (activeSlideIndex === 1) {
    scheduleSaldoRotation();
  }
}

async function loadSchedules() { // Memuat dan merender CSV secara paralel dengan cache instan agar loading cepat
  const cachedWaktu = readCache(CACHE_KEYS.waktuSholat);
  const cachedRawatib = readCache(CACHE_KEYS.rawatib);
  const cachedJumat = readCache(CACHE_KEYS.jumat);

  if (Array.isArray(cachedWaktu) && cachedWaktu.length) {
    syncPrayerMetaWithRows(cachedWaktu);
  }
  if (Array.isArray(cachedRawatib) && cachedRawatib.length && !cachedRawatibRows.length) {
    cachedRawatibRows = cachedRawatib;
    renderRawatib(cachedRawatib);
  }
  if (Array.isArray(cachedJumat) && cachedJumat.length && !cachedJumatRows.length) {
    cachedJumatRows = cachedJumat;
    renderJumat(cachedJumat);
  }

  const [waktuResult, rawatibResult, jumatResult] = await Promise.allSettled([
    fetchCSV("jadwal-waktu-sholat.csv"),
    fetchCSV("jadwal-rawatib.csv"),
    fetchCSV("jadwal-jumat.csv"),
  ]);

  let waktuSholatLoaded = false;
  if (waktuResult.status === "fulfilled") {
    const waktuSholatRows = parseCSV(waktuResult.value);
    syncPrayerMetaWithRows(waktuSholatRows);
    writeCache(CACHE_KEYS.waktuSholat, waktuSholatRows);
    waktuSholatLoaded = true;
  } else {
    console.warn("Memakai acuan PRAYER_META bawaan:", waktuResult.reason?.message || waktuResult.reason);
  }

  if (rawatibResult.status === "fulfilled") {
    const rawatibRows = parseCSV(rawatibResult.value);
    cachedRawatibRows = rawatibRows;
    writeCache(CACHE_KEYS.rawatib, rawatibRows);
    renderRawatib(rawatibRows);
  } else {
    console.error(rawatibResult.reason);
    if (elRawatibGrid && !cachedRawatibRows.length) {
      elRawatibGrid.innerHTML = `<p class="tv-loading">Gagal memuat jadwal-rawatib.csv. Pastikan server lokal aktif dan file tersedia.</p>`;
    }
  }

  if (jumatResult.status === "fulfilled") {
    const jumatRows = parseCSV(jumatResult.value);
    cachedJumatRows = jumatRows;
    writeCache(CACHE_KEYS.jumat, jumatRows);
    renderJumat(jumatRows);
  } else {
    console.error(jumatResult.reason);
    if (elJumatCard && !cachedJumatRows.length) {
      elJumatCard.innerHTML = `<p class="tv-loading">Gagal memuat jadwal-jumat.csv. Pastikan server lokal aktif dan file tersedia.</p>`;
    }
  }

  const now = new Date();
  if (elSyncInfo && (rawatibResult.status === "fulfilled" || jumatResult.status === "fulfilled")) {
    const sumberInfo = waktuSholatLoaded
      ? "jadwal-rawatib.csv, jadwal-jumat.csv & jadwal-waktu-sholat.csv"
      : "jadwal-rawatib.csv & jadwal-jumat.csv";
    elSyncInfo.textContent = `Sumber: ${sumberInfo} • Update: ${padZero(now.getHours())}:${padZero(now.getMinutes())}:${padZero(now.getSeconds())}`;
  }
}

function initTV() { // Inisialisasi tampilan TV saat halaman siap
  updateClock();
  setInterval(updateClock, 1000);

  loadSchedules();
  setInterval(loadSchedules, INTERVAL_RELOAD_MS);

  if (elSlideInfo && slides[activeSlideIndex]) {
    elSlideInfo.textContent = `Mode Otomatis: ${slides[activeSlideIndex].label} (berganti tiap ${INTERVAL_SLIDE_MS / 1000} detik)`;
  }

  if (slideIntervalTimer) clearInterval(slideIntervalTimer);
  slideIntervalTimer = setInterval(switchSlide, INTERVAL_SLIDE_MS);
}

document.addEventListener("DOMContentLoaded", initTV);