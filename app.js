(function () {
  const WAKTU_SHOLAT = [
    { key: "subuh", label: "Subuh" },
    { key: "dzuhur", label: "Dzuhur" },
    { key: "ashar", label: "Ashar" },
    { key: "maghrib", label: "Maghrib" },
    { key: "isya", label: "Isya" }
  ];

  function getTodayISO() {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  }

  function formatTanggalIndo(isoDate) {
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

  function safeText(val, fallback = "-") {
    return val !== undefined && val !== null && String(val).trim() !== ""
      ? String(val).trim()
      : fallback;
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let cur = "";
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          cur += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          cur += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ",") {
          row.push(cur);
          cur = "";
        } else if (ch === "\n") {
          row.push(cur.replace(/\r$/, ""));
          if (row.some((cell) => cell.trim() !== "")) {
            rows.push(row);
          }
          row = [];
          cur = "";
        } else {
          cur += ch;
        }
      }
    }

    if (cur.length > 0 || row.length > 0) {
      row.push(cur.replace(/\r$/, ""));
      if (row.some((cell) => cell.trim() !== "")) {
        rows.push(row);
      }
    }

    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => h.trim().replace(/^\uFEFF/, ""));
    return rows.slice(1).map((cols) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = (cols[idx] || "").trim();
      });
      return obj;
    });
  }

  async function loadCSV(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Gagal memuat ${url}`);
    const text = await res.text();
    return parseCSV(text);
  }

  function mapRawatibCSV(rows) {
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

  function mapJumatCSV(rows) {
    return rows.map((r) => ({
      tanggal: r.tanggal,
      labelTanggal: r.label_tanggal || r.tanggal,
      khatib: r.khatib,
      imam: r.imam,
      muadzin: r.muadzin,
      catatan: r.catatan
    }));
  }

  function initHeaderAndFooter(todayISO) {
    const cfg = (window.DATA_IBADAH && window.DATA_IBADAH.masjid) || {};
    document.title = `Informasi Ibadah — ${safeText(cfg.nama, "Masjid")}`;
    document.getElementById("nama-masjid").textContent = safeText(cfg.nama, "Masjid Al-Iman");
    document.getElementById("lokasi-masjid").textContent = safeText(cfg.lokasi, "");
    document.getElementById("label-periode").textContent = `Jadwal: ${safeText(cfg.periode, "Bulan Ini")}`;
    document.getElementById("tanggal-hari-ini").textContent = `Hari ini: ${formatTanggalIndo(todayISO)}`;
    document.getElementById("footer-info").textContent = `${safeText(cfg.nama, "Masjid Al-Iman")} — Bidang Ibadah`;
  }

  function initPengumuman() {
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

  function findNextJumatIndex(list, todayISO) {
    if (!list.length) return -1;
    const idx = list.findIndex((item) => item.tanggal >= todayISO);
    return idx !== -1 ? idx : list.length - 1;
  }

  function renderJumat(list, todayISO) {
    const nextIdx = findNextJumatIndex(list, todayISO);
    const nextItem = nextIdx >= 0 ? list[nextIdx] : null;

    const badgeEl = document.getElementById("jumat-terdekat-tgl");
    const bodyEl = document.getElementById("jumat-terdekat-body");

    if (!nextItem) {
      badgeEl.textContent = "-";
      bodyEl.innerHTML = `<p class="muted">Belum ada jadwal Jum'at di CSV.</p>`;
    } else {
      badgeEl.textContent = nextItem.labelTanggal || formatTanggalIndo(nextItem.tanggal);
      bodyEl.innerHTML = `
        <div class="petugas-row"><span class="petugas-role">Khatib</span><span class="petugas-name">${safeText(nextItem.khatib)}</span></div>
        <div class="petugas-row"><span class="petugas-role">Imam</span><span class="petugas-name">${safeText(nextItem.imam)}</span></div>
        <div class="petugas-row"><span class="petugas-role">Muadzin</span><span class="petugas-name">${safeText(nextItem.muadzin)}</span></div>
        ${nextItem.catatan ? `<div class="petugas-row"><span class="petugas-role">Catatan</span><span class="petugas-name">${safeText(nextItem.catatan)}</span></div>` : ""}
      `;
    }

    const monthContainer = document.getElementById("list-jumat-bulanan");
    if (!list.length) {
      monthContainer.innerHTML = `<p class="muted">Jadwal Jum'at bulanan belum tersedia.</p>`;
      return;
    }

    monthContainer.innerHTML = list
      .map((item, idx) => {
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
  }

  function renderRawatibHariIni(list, todayISO) {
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

  function renderRawatibBulanan(list, todayISO) {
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

    function draw() {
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

      filterBar.querySelectorAll(".filter-btn").forEach((btn) => {
        btn.addEventListener("click", () => {
          activeFilter = btn.dataset.pekan;
          draw();
        });
      });
    }

    draw();
  }

  function initTabs() {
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

  document.addEventListener("DOMContentLoaded", async () => {
    const todayISO = getTodayISO();
    initHeaderAndFooter(todayISO);
    initPengumuman();
    initTabs();

    let jumatList = [];
    let rawatibList = [];

    try {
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