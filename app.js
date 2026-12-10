(function () { // IIFE agar variabel dan fungsi tetap terbungkus dan tidak mencemari scope global
  const WAKTU_SHOLAT = [ // Daftar 5 waktu sholat rawatib beserta kunci kolom di CSV dan label tampilannya
    { key: "subuh", label: "Subuh" },
    { key: "dzuhur", label: "Dzuhur" },
    { key: "ashar", label: "Ashar" },
    { key: "maghrib", label: "Maghrib" },
    { key: "isya", label: "Isya" }
  ];

  const NAMA_BULAN_ID = { // Pemetaan kode bulan 2 digit ke nama bulan Bahasa Indonesia
    "01": "Januari",
    "02": "Februari",
    "03": "Maret",
    "04": "April",
    "05": "Mei",
    "06": "Juni",
    "07": "Juli",
    "08": "Agustus",
    "09": "September",
    "10": "Oktober",
    "11": "November",
    "12": "Desember"
  };

  function getTodayISO() { // Mengambil tanggal lokal hari ini dalam format YYYY-MM-DD
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatTanggalIndo(isoDate) { // Mengubah tanggal YYYY-MM-DD menjadi format tanggal Indonesia singkat
    const parts = (isoDate || "").split("-").map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) return isoDate || "-";
    const dt = new Date(parts[0], parts[1] - 1, parts[2]);
    return dt.toLocaleDateString("id-ID", {
      weekday: "long",
      day: "numeric",
      month: "short",
      year: "numeric"
    });
  }

  function formatBulanTahun(ym) { // Mengubah format YYYY-MM (misal: "2027-01") menjadi "Januari 2027"
    const [year, month] = String(ym || "").split("-");
    const namaBulan = NAMA_BULAN_ID[month];
    return namaBulan && year ? `${namaBulan} ${year}` : ym || "-";
  }

  function safeText(val, fallback = "-") { // Membersihkan spasi teks dan mengembalikan nilai fallback jika kosong
    return val !== undefined && val !== null && String(val).trim() !== ""
      ? String(val).trim()
      : fallback;
  }

  function parseCSV(text) { // Parser CSV yang mendukung tanda kutip ganda ("..."), koma di dalam kutip, dan baris baru
    const rows = [];
    let row = [];
    let cur = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) { // Telusuri tiap karakter teks CSV
      const ch = text[i];
      const next = text[i + 1];

      if (inQuotes) { // Jika posisi sedang berada di dalam tanda kutip ganda
        if (ch === '"' && next === '"') { // Escaped quote ("") -> tulis satu tanda kutip literal
          cur += '"';
          i++;
        } else if (ch === '"') { // Tanda kutip penutup
          inQuotes = false;
        } else { // Karakter biasa di dalam kutip (termasuk koma)
          cur += ch;
        }
      } else { // Jika posisi berada di luar tanda kutip ganda
        if (ch === '"') { // Tanda kutip pembuka
          inQuotes = true;
        } else if (ch === ",") { // Koma di luar kutip menandakan batas kolom
          row.push(cur);
          cur = "";
        } else if (ch === "\n") { // Akhir baris
          row.push(cur.replace(/\r$/, ""));
          if (row.some((cell) => cell.trim() !== "")) { // Abaikan baris yang benar-benar kosong
            rows.push(row);
          }
          row = [];
          cur = "";
        } else { // Karakter biasa di luar kutip
          cur += ch;
        }
      }
    }

    if (cur.length > 0 || row.length > 0) { // Tangani baris terakhir jika file tidak diakhiri newline
      row.push(cur.replace(/\r$/, ""));
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
    }

    if (rows.length < 2) return []; // Tidak ada data jika hanya header atau kosong
    const headers = rows[0].map((h) => h.trim().replace(/^\uFEFF/, "")); // Bersihkan BOM UTF-8 pada header pertama
    return rows.slice(1).map((cols) => { // Ubah tiap baris menjadi objek berdasarkan nama header
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = (cols[idx] || "").trim();
      });
      return obj;
    });
  }

  async function loadCSV(url) { // Mengambil file CSV tanpa cache lama dan menguraikannya menjadi array objek
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Gagal memuat ${url}`);
    const text = await res.text();
    return parseCSV(text);
  }

  function mapRawatibCSV(rows) { // Memetakan baris CSV rawatib ke struktur data internal aplikasi
    return rows.map((r, idx) => {
      const pekanNum = Number(r.pekan) || Math.floor(idx / 7) + 1;
      return {
        tanggal: r.tanggal,
        hari: r.hari,
        pekan: pekanNum,
        sholat: {
          subuh:   { imam: r.subuh_imam,   muadzin: r.subuh_muadzin },
          dzuhur:  { imam: r.dzuhur_imam,  muadzin: r.dzuhur_muadzin },
          ashar:   { imam: r.ashar_imam,   muadzin: r.ashar_muadzin },
          maghrib: { imam: r.maghrib_imam, muadzin: r.maghrib_muadzin },
          isya:    { imam: r.isya_imam,    muadzin: r.isya_muadzin }
        }
      };
    });
  }

  function mapJumatCSV(rows) { // Memetakan baris CSV jadwal Jum'at ke struktur data internal aplikasi
    return rows.map((r) => ({
      tanggal: r.tanggal,
      labelTanggal: r.label_tanggal || r.tanggal,
      khatib: r.khatib,
      imam: r.imam,
      muadzin: r.muadzin,
      catatan: r.catatan
    }));
  }

  function initHeaderAndFooter(todayISO) { // Mengisi informasi identitas masjid, periode, tanggal, dan footer
    const cfg = (window.DATA_IBADAH && window.DATA_IBADAH.masjid) || {};
    document.title = `Informasi Ibadah — ${safeText(cfg.nama, "Masjid")}`;
    document.getElementById("nama-masjid").textContent = safeText(cfg.nama, "Masjid Al-Iman");
    document.getElementById("lokasi-masjid").textContent = safeText(cfg.lokasi, "");
    document.getElementById("label-periode").textContent = `Jadwal: ${safeText(cfg.periode, "Bulan Ini")}`;
    document.getElementById("tanggal-hari-ini").textContent = `Hari ini: ${formatTanggalIndo(todayISO)}`;
    document.getElementById("footer-info").textContent = `${safeText(cfg.nama, "Masjid Al-Iman")} — Bidang Ibadah`;
  }

  function initPengumuman() { // Menampilkan kotak pengumuman jika diaktifkan pada DATA_IBADAH
    const box = document.getElementById("pengumuman-box");
    const p = window.DATA_IBADAH && window.DATA_IBADAH.pengumuman;
    if (!p || !p.aktif || (!p.judul && !p.isi)) {
      box.classList.add("hidden");
      return;
    }
    document.getElementById("pengumuman-judul").textContent = safeText(p.judul, "Informasi Bidang Ibadah");
    document.getElementById("pengumuman-isi").textContent = safeText(p.isi, "");
    box.classList.remove("hidden");
  }

  function findNextJumatIndex(list, todayISO) { // Mencari indeks jadwal Jum'at terdekat (>= hari ini), atau terakhir jika semua sudah lewat
    if (!list.length) return -1;
    const idx = list.findIndex((item) => item.tanggal >= todayISO);
    return idx !== -1 ? idx : list.length - 1;
  }

  function renderJumat(list, todayISO) { // Merender kartu sorotan Jum'at terdekat + tab bulan + daftar Jum'at per bulan
    const nextIdx = findNextJumatIndex(list, todayISO);
    const nextItem = nextIdx >= 0 ? list[nextIdx] : null;

    const badgeEl = document.getElementById("jumat-terdekat-tgl");
    const bodyEl = document.getElementById("jumat-terdekat-body");

    if (!nextItem) { // Jika tidak ada data jadwal Jum'at sama sekali
      badgeEl.textContent = "-";
      bodyEl.innerHTML = `<p class="muted">Belum ada jadwal Jum'at di CSV.</p>`;
    } else { // Tampilkan detail Khatib, Imam, Muadzin, dan Catatan pada kartu sorotan terdekat
      badgeEl.textContent = nextItem.labelTanggal || formatTanggalIndo(nextItem.tanggal);
      bodyEl.innerHTML = `
        <div class="petugas-row"><span class="petugas-role">Khatib</span><span class="petugas-name">${safeText(nextItem.khatib)}</span></div>
        <div class="petugas-row"><span class="petugas-role">Imam</span><span class="petugas-name">${safeText(nextItem.imam)}</span></div>
        <div class="petugas-row"><span class="petugas-role">Muadzin</span><span class="petugas-name">${safeText(nextItem.muadzin)}</span></div>
        ${nextItem.catatan ? `<div class="petugas-row"><span class="petugas-role">Catatan</span><span class="petugas-name">${safeText(nextItem.catatan)}</span></div>` : ""}
      `;
    }

    const filterBar = document.getElementById("filter-bulan-jumat");
    const monthContainer = document.getElementById("list-jumat-bulanan");

    if (!list.length) { // Kosongkan tab dan beri pesan jika daftar Jum'at kosong
      if (filterBar) filterBar.innerHTML = "";
      monthContainer.innerHTML = `<p class="muted">Jadwal Jum'at bulanan belum tersedia.</p>`;
      return;
    }

    const indexedList = list.map((item, idx) => ({ item, idx })); // Pertahankan indeks asli agar penanda nextIdx tetap akurat meski difilter per bulan

    const months = Array.from( // Kumpulkan daftar bulan unik (YYYY-MM) dari data CSV, otomatis mencakup Des 2026 dan bulan 2027
      new Set(
        indexedList
          .map(({ item }) => {
            const match = String(item.tanggal || "").trim().match(/^(\d{4}-\d{2})/);
            return match ? match[1] : "";
          })
          .filter(Boolean)
      )
    ).sort();

    const currentYM = todayISO.slice(0, 7); // Bulan berjalan saat ini (YYYY-MM)
    const nextYM = nextItem && /^\d{4}-\d{2}/.test(nextItem.tanggal) ? nextItem.tanggal.slice(0, 7) : ""; // Bulan jadwal Jum'at terdekat

    let activeMonth = months.includes(currentYM) // Pilih tab bulan aktif awal secara otomatis
      ? currentYM
      : (months.includes(nextYM) ? nextYM : (months[0] || "all"));

    const filters = [ // Susunan tab bulan diikuti tab "Semua"
      ...months.map((ym) => ({ id: ym, label: formatBulanTahun(ym) })),
      { id: "all", label: "Semua" }
    ];

    function drawJumatList() { // Menggambar ulang tombol tab bulan dan daftar kartu Jum'at sesuai tab yang dipilih
      if (filterBar) {
        filterBar.innerHTML = filters
          .map(
            (f) =>
              `<button type="button" class="filter-btn ${activeMonth === f.id ? "active" : ""}" data-bulan="${f.id}">${f.label}</button>`
          )
          .join("");
      }

      const filtered = // Saring item berdasarkan bulan terpilih atau tampilkan semua
        activeMonth === "all"
          ? indexedList
          : indexedList.filter(({ item }) => String(item.tanggal || "").trim().startsWith(`${activeMonth}-`));

      monthContainer.innerHTML = filtered
        .map(({ item, idx }) => {
          const isNext = idx === nextIdx;
          return `
            <article class="jumat-item ${isNext ? "is-next" : ""}">
              <div class="jumat-top">
                <span class="jumat-date">${safeText(item.labelTanggal, formatTanggalIndo(item.tanggal))}</span>
                ${isNext ? `<span class="badge-next">Jum'at Terdekat</span>` : ""}
              </div>
              <div class="petugas-row"><span class="petugas-role">Khatib</span><span class="petugas-name">${safeText(item.khatib)}</span></div>
              <div class="petugas-row"><span class="petugas-role">Imam</span><span class="petugas-name">${safeText(item.imam)}</span></div>
              <div class="petugas-row"><span class="petugas-role">Muadzin</span><span class="petugas-name">${safeText(item.muadzin)}</span></div>
            </article>
          `;
        })
        .join("");

      if (filterBar) { // Pasang event click pada setiap tab bulan
        filterBar.querySelectorAll(".filter-btn").forEach((btn) => {
          btn.addEventListener("click", () => {
            activeMonth = btn.dataset.bulan;
            drawJumatList();
          });
        });
      }
    }

    drawJumatList(); // Render awal tab bulan dan kartu Jum'at
  }

  function renderRawatibHariIni(list, todayISO) { // Merender daftar petugas rawatib 5 waktu untuk hari ini (atau jadwal terdekat)
    const todayData = list.find((d) => d.tanggal === todayISO) || list[0];
    const badgeEl = document.getElementById("rawatib-hari-ini-tgl");
    const bodyEl = document.getElementById("rawatib-hari-ini-body");

    if (!todayData) {
      badgeEl.textContent = "-";
      bodyEl.innerHTML = `<p class="muted">Jadwal rawatib belum tersedia.</p>`;
      return;
    }

    const isExactToday = todayData.tanggal === todayISO;
    const tanggalLabel = todayData.hari || formatTanggalIndo(todayData.tanggal);
    badgeEl.textContent = isExactToday ? tanggalLabel : `Jadwal: ${tanggalLabel}`;

    bodyEl.innerHTML = WAKTU_SHOLAT.map((w) => {
      const slot = (todayData.sholat && todayData.sholat[w.key]) || {};
      return `
        <div class="sholat-slot">
          <span class="sholat-name">${w.label}</span>
          <div class="sholat-petugas">
            <span>Imam: <strong>${safeText(slot.imam)}</strong></span>
            <span>Muadzin: <strong>${safeText(slot.muadzin)}</strong></span>
          </div>
        </div>
      `;
    }).join("");
  }

  function renderRawatibBulanan(list, todayISO) { // Merender jadwal rawatib bulanan dengan filter per pekan dan opsi semua
    const filterBar = document.getElementById("filter-pekan");
    const gridEl = document.getElementById("list-rawatib-bulanan");

    if (!list.length) {
      filterBar.innerHTML = "";
      gridEl.innerHTML = `<p class="muted">Jadwal rawatib 1 bulan belum tersedia.</p>`;
      return;
    }

    const weeks = Array.from(new Set(list.map((item) => item.pekan).filter(Boolean))).sort((a, b) => a - b);
    const todayItem = list.find((d) => d.tanggal === todayISO);
    let activeFilter = todayItem && todayItem.pekan ? String(todayItem.pekan) : (weeks[0] ? String(weeks[0]) : "all");

    const filters = [
      ...weeks.map((w) => ({ id: String(w), label: `Pekan ${w}` })),
      { id: "all", label: "Semua 1 Bulan" }
    ];

    function draw() { // Menggambar ulang tombol filter pekan dan kartu jadwal harian
      filterBar.innerHTML = filters
        .map(
          (f) =>
            `<button type="button" class="filter-btn ${activeFilter === f.id ? "active" : ""}" data-pekan="${f.id}">${f.label}</button>`
        )
        .join("");

      const filtered =
        activeFilter === "all" ? list : list.filter((item) => String(item.pekan) === activeFilter);

      gridEl.innerHTML = filtered
        .map((day) => {
          const isToday = day.tanggal === todayISO;
          const rowsHtml = WAKTU_SHOLAT.map((w) => {
            const slot = (day.sholat && day.sholat[w.key]) || {};
            return `
              <tr>
                <td class="waktu-label">${w.label}</td>
                <td>${safeText(slot.imam)}</td>
                <td>${safeText(slot.muadzin)}</td>
              </tr>
            `;
          }).join("");

          return `
            <article class="day-card ${isToday ? "is-today" : ""}">
              <div class="day-card-header">
                <span class="day-title">${safeText(day.hari, formatTanggalIndo(day.tanggal))}${isToday ? " · Hari Ini" : ""}</span>
                ${day.pekan ? `<span class="day-pekan">Pekan ${day.pekan}</span>` : ""}
              </div>
              <table class="day-sholat-table">
                <thead>
                  <tr>
                    <th>Waktu</th>
                    <th>Imam</th>
                    <th>Muadzin</th>
                  </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
              </table>
            </article>
          `;
        })
        .join("");

      filterBar.querySelectorAll(".filter-btn").forEach((btn) => { // Pasang event click pada tiap tombol pekan
        btn.addEventListener("click", () => {
          activeFilter = btn.dataset.pekan;
          draw();
        });
      });
    }

    draw();
  }

  function initTabs() { // Mengatur perpindahan tab navigasi utama (Bidang Ibadah, Sejarah & Pengurus, Kegiatan Masjid)
    const navBtns = document.querySelectorAll(".nav-btn");
    const panels = document.querySelectorAll(".tab-panel");

    navBtns.forEach((btn) => {
      btn.addEventListener("click", () => {
        const targetId = btn.dataset.target;
        navBtns.forEach((b) => b.classList.toggle("active", b === btn));
        panels.forEach((p) => p.classList.toggle("active", p.id === targetId));
      });
    });
  }

  document.addEventListener("DOMContentLoaded", async () => { // Inisialisasi halaman setelah seluruh DOM siap
    const todayISO = getTodayISO();
    initHeaderAndFooter(todayISO);
    initPengumuman();
    initTabs();

    let jumatList = [];
    let rawatibList = [];

    try { // Muat data CSV terbaru; jika gagal (misal dibuka langsung tanpa server), gunakan fallback DATA_IBADAH bila ada
      const [jumatRows, rawatibRows] = await Promise.all([
        loadCSV("jadwal-jumat.csv"),
        loadCSV("jadwal-rawatib.csv")
      ]);
      jumatList = mapJumatCSV(jumatRows);
      rawatibList = mapRawatibCSV(rawatibRows);
    } catch (err) {
      jumatList = (window.DATA_IBADAH && window.DATA_IBADAH.jadwalJumat) || [];
      rawatibList = (window.DATA_IBADAH && window.DATA_IBADAH.jadwalRawatib) || [];
    }

    renderJumat(jumatList, todayISO);
    renderRawatibHariIni(rawatibList, todayISO);
    renderRawatibBulanan(rawatibList, todayISO);
  });
})();