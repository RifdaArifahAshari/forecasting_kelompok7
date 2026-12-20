/* ==========================================================================
   BITCOIN FORECASTING DASHBOARD — STATIC CLIENT-SIDE APP (GITHUB PAGES)
   Membaca data/btc_daily.csv, data/test_2025.csv, data/forecast.csv via fetch()
   ========================================================================== */

const state = {
  daily: [],
  dailyMap: new Map(),
  test2025: [],
  testMap: new Map(),
  forecast: [],
  forecastMap: new Map(),
  lastActualDate: null,
  lastActualClose: 0,
  minHistDate: null,
  maxForecastDate: null,
  selectedDate: "2026-01-25",
  overviewRange: "90", // default 90D seperti desain
  evalFilter: "all",
  evalSearch: "",
  charts: {},
};

const BULAN_PENDEK = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
const BULAN_PANJANG = [
  "Januari", "Februari", "Maret", "April", "Mei", "Juni",
  "Juli", "Agustus", "September", "Oktober", "November", "Desember",
];

// ---------------- Utilitas Format & CSV Parser ----------------
function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) return [];
  const headers = lines[0].split(",").map((h) => h.trim());
  const rows = [];
  for (let i = 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const vals = line.split(",");
    const obj = {};
    for (let j = 0; j < headers.length; j++) {
      const raw = vals[j] !== undefined ? vals[j].trim() : "";
      if (j === 0 || headers[j] === "date" || headers[j] === "verdict" || headers[j] === "type") {
        obj[headers[j]] = raw;
      } else {
        const num = Number(raw);
        obj[headers[j]] = Number.isNaN(num) ? raw : num;
      }
    }
    rows.push(obj);
  }
  return rows;
}

function fmtUSD(v, decimals = 0) {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  return "$" + Number(v).toLocaleString("en-US", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtSignedUSD(v) {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  const sign = v >= 0 ? "+" : "-";
  return sign + fmtUSD(Math.abs(v), 2);
}

function fmtPct(v, signed = false) {
  if (v === null || v === undefined || Number.isNaN(v)) return "-";
  const sign = signed && v >= 0 ? "+" : "";
  return `${sign}${Number(v).toFixed(2)}%`;
}

function fmtDateShort(isoDate) {
  if (!isoDate || isoDate.length < 10) return isoDate || "-";
  const [y, m, d] = isoDate.split("-");
  return `${Number(d)} ${BULAN_PENDEK[Number(m) - 1]} ${y}`;
}

function fmtDateLong(isoDate) {
  if (!isoDate || isoDate.length < 10) return isoDate || "-";
  const [y, m, d] = isoDate.split("-");
  return `${Number(d)} ${BULAN_PANJANG[Number(m) - 1]} ${y}`;
}

function fmtChartLabel(isoDate) {
  if (!isoDate || isoDate.length < 10) return isoDate || "";
  const [y, m, d] = isoDate.split("-");
  return `${Number(d)} ${BULAN_PENDEK[Number(m) - 1]} ${y}`;
}

function addDays(isoDate, delta) {
  const d = new Date(isoDate + "T00:00:00Z");
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function getVerdict(ape) {
  if (ape <= 1.5) return { label: "Akurat", cls: "ok" };
  if (ape <= 3.0) return { label: "Cukup Dekat", cls: "warn" };
  return { label: "Meleset", cls: "bad" };
}

// ---------------- Plugin Chart.js: Garis Vertikal "Data terakhir" ----------------
const lastDataLinePlugin = {
  id: "lastDataLine",
  afterDatasetsDraw(chart, args, pluginOptions) {
    const idx = pluginOptions ? pluginOptions.index : null;
    if (idx === null || idx === undefined || idx < 0) return;

    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales || !scales.x) return;

    const xPos = scales.x.getPixelForValue(idx);
    const { top, bottom } = chartArea;

    ctx.save();
    // Garis vertikal putus-putus
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#1E293B";
    ctx.lineWidth = 1.5;
    ctx.moveTo(xPos, top);
    ctx.lineTo(xPos, bottom);
    ctx.stroke();

    // Label pill "Data terakhir"
    const label = "Data terakhir";
    ctx.setLineDash([]);
    ctx.font = "600 11px Inter, Segoe UI, sans-serif";
    const textW = ctx.measureText(label).width;
    const padX = 9;
    const boxW = textW + padX * 2;
    const boxH = 22;
    let boxX = xPos - boxW / 2;
    if (boxX < chartArea.left) boxX = chartArea.left;
    if (boxX + boxW > chartArea.right) boxX = chartArea.right - boxW;
    const boxY = Math.max(2, top - boxH - 4);

    ctx.fillStyle = "#E2E8F0";
    ctx.beginPath();
    if (ctx.roundRect) {
      ctx.roundRect(boxX, boxY, boxW, boxH, 6);
    } else {
      ctx.rect(boxX, boxY, boxW, boxH);
    }
    ctx.fill();

    ctx.fillStyle = "#1E293B";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(label, boxX + boxW / 2, boxY + boxH / 2);
    ctx.restore();
  },
};

// ---------------- Perhitungan Metrik Evaluasi dari test_2025.csv ----------------
function calcRegressionMetrics(yTrue, yPred, lowArr = null, highArr = null) {
  const n = yTrue.length;
  let sumAbs = 0;
  let sumSq = 0;
  let sumApe = 0;
  let sumY = 0;
  let covCount = 0;

  for (let i = 0; i < n; i++) {
    const err = yPred[i] - yTrue[i];
    sumAbs += Math.abs(err);
    sumSq += err * err;
    sumApe += Math.abs(err) / yTrue[i];
    sumY += yTrue[i];
    if (lowArr && highArr && yTrue[i] >= lowArr[i] && yTrue[i] <= highArr[i]) {
      covCount++;
    }
  }
  const meanY = sumY / n;
  let ssTot = 0;
  for (let i = 0; i < n; i++) {
    ssTot += (yTrue[i] - meanY) ** 2;
  }
  return {
    mae: sumAbs / n,
    rmse: Math.sqrt(sumSq / n),
    mape: (sumApe / n) * 100,
    r2: 1 - sumSq / ssTot,
    cov90: lowArr ? (covCount / n) * 100 : null,
  };
}

function calcClassificationMetrics(rows) {
  let tn = 0, fp = 0, fn = 0, tp = 0;
  rows.forEach((r) => {
    const yt = r.actual_ret_pct >= 0 ? 1 : 0;
    const yp = r.pred_ret_pct >= 0 ? 1 : 0;
    if (yt === 0 && yp === 0) tn++;
    else if (yt === 0 && yp === 1) fp++;
    else if (yt === 1 && yp === 0) fn++;
    else tp++;
  });

  const total = rows.length || 1;
  const accuracy = ((tp + tn) / total) * 100;

  const prec1 = tp + fp > 0 ? (tp / (tp + fp)) * 100 : 0;
  const rec1 = tp + fn > 0 ? (tp / (tp + fn)) * 100 : 0;
  const f1_1 = prec1 + rec1 > 0 ? (2 * prec1 * rec1) / (prec1 + rec1) : 0;

  const prec0 = tn + fn > 0 ? (tn / (tn + fn)) * 100 : 0;
  const rec0 = tn + fp > 0 ? (tn / (tn + fp)) * 100 : 0;
  const f1_0 = prec0 + rec0 > 0 ? (2 * prec0 * rec0) / (prec0 + rec0) : 0;

  const sup1 = tp + fn;
  const sup0 = tn + fp;
  const precW = (prec1 * sup1 + prec0 * sup0) / total;
  const recW = (rec1 * sup1 + rec0 * sup0) / total;
  const f1W = (f1_1 * sup1 + f1_0 * sup0) / total;

  return {
    accuracy,
    precW,
    recW,
    f1W,
    naik: { precision: prec1, recall: rec1, f1: f1_1, support: sup1 },
    turun: { precision: prec0, recall: rec0, f1: f1_0, support: sup0 },
    cm: { tn, fp, fn, tp },
  };
}

// ---------------- Inisialisasi & Muat Data ----------------
async function initApp() {
  const banner = document.getElementById("loadingBanner");
  try {
    const [dailyText, testText, forecastText] = await Promise.all([
      fetch("data/btc_daily.csv").then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/btc_daily.csv");
        return r.text();
      }),
      fetch("data/test_2025.csv").then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/test_2025.csv");
        return r.text();
      }),
      fetch("data/forecast.csv").then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/forecast.csv");
        return r.text();
      }),
    ]);

    state.daily = parseCSV(dailyText);
    state.test2025 = parseCSV(testText);
    state.forecast = parseCSV(forecastText);

    state.daily.forEach((r, idx) => {
      r._idx = idx;
      state.dailyMap.set(r.date, r);
    });
    state.test2025.forEach((r) => state.testMap.set(r.date, r));
    state.forecast.forEach((r) => state.forecastMap.set(r.date, r));

    const lastDaily = state.daily[state.daily.length - 1];
    state.lastActualDate = lastDaily.date;
    state.lastActualClose = lastDaily.close;
    state.minHistDate = state.daily[0].date;
    state.maxForecastDate = state.forecast[state.forecast.length - 1].date;

    document.getElementById("dataRangeSubtitle").textContent =
      `BTC/USD • Data hingga ${fmtDateLong(state.lastActualDate)}`;

    const dateInput = document.getElementById("forecastDateInput");
    dateInput.min = state.minHistDate;
    dateInput.max = state.maxForecastDate;
    const defaultSel = state.forecastMap.has("2026-01-25") ? "2026-01-25" : addDays(state.lastActualDate, 1);
    state.selectedDate = defaultSel;
    dateInput.value = defaultSel;

    document.getElementById("forecastLimitInfo").textContent =
      `Pilih tanggal mana saja (${state.minHistDate} s/d ${state.maxForecastDate}). Data fakta tersedia hingga ${state.lastActualDate}.`;

    banner.classList.add("hidden");

    setupEvents();
    renderOverviewMenu();
    renderInteractiveForecast();
    renderMilestoneTable();
    renderEvaluationMenu();
  } catch (err) {
    banner.classList.add("error");
    banner.textContent = `Terjadi kesalahan saat memuat data: ${err.message}. Pastikan situs dibuka melalui server web (GitHub Pages atau Live Server), bukan langsung file://.`;
    console.error(err);
  }
}

// ---------------- Event Navigasi & Kontrol ----------------
function switchTab(tabName) {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".tab-panel").forEach((panel) => {
    panel.classList.toggle("active", panel.id === `tab-${tabName}`);
  });
}

function setupEvents() {
  document.querySelectorAll(".nav-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  // Menu 1: Pilihan rentang grafik overview (7D / 30D / 90D / 1Y)
  document.querySelectorAll("#overviewRangeGroup .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#overviewRangeGroup .chip-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.overviewRange = btn.dataset.range;
      renderOverviewTrendChart();
    });
  });

  // Menu 2: Kontrol tanggal & horizon
  const dateInput = document.getElementById("forecastDateInput");
  document.getElementById("btnCheckDate").addEventListener("click", () => {
    if (dateInput.value) {
      state.selectedDate = dateInput.value;
      renderInteractiveForecast();
    }
  });
  dateInput.addEventListener("change", () => {
    if (dateInput.value) {
      state.selectedDate = dateInput.value;
      renderInteractiveForecast();
    }
  });
  document.getElementById("btnPrevDay").addEventListener("click", () => {
    const prev = addDays(state.selectedDate, -1);
    if (prev >= state.minHistDate) {
      state.selectedDate = prev;
      dateInput.value = prev;
      renderInteractiveForecast();
    }
  });
  document.getElementById("btnNextDay").addEventListener("click", () => {
    const next = addDays(state.selectedDate, 1);
    if (next <= state.maxForecastDate) {
      state.selectedDate = next;
      dateInput.value = next;
      renderInteractiveForecast();
    }
  });
  document.getElementById("horizonSelect").addEventListener("change", () => {
    renderInteractiveForecast();
  });

  document.querySelectorAll("[data-quick]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const q = btn.dataset.quick;
      let target = q;
      if (q === "tomorrow") target = addDays(state.lastActualDate, 1);
      else if (q.startsWith("+")) target = addDays(state.lastActualDate, Number(q.slice(1)));
      if (target > state.maxForecastDate) target = state.maxForecastDate;
      state.selectedDate = target;
      dateInput.value = target;
      renderInteractiveForecast();
    });
  });

  // Menu 3: Filter tabel evaluasi
  document.getElementById("evalSearchInput").addEventListener("input", (e) => {
    state.evalSearch = e.target.value.trim();
    renderEvalDetailTable();
  });
  document.querySelectorAll("#evalFilterGroup .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#evalFilterGroup .chip-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.evalFilter = btn.dataset.flt;
      renderEvalDetailTable();
    });
  });
}

// ---------------- MENU 1: DASHBOARD UTAMA ----------------
function renderOverviewMenu() {
  const futureList = state.forecast.filter((r) => r.type === "future_projection");
  const nextDay = futureList[0];

  // KPI 1: Harga Terakhir
  document.getElementById("kpiLatestPrice").textContent = fmtUSD(state.lastActualClose, 2);
  document.getElementById("kpiLatestMeta").textContent = fmtDateShort(state.lastActualDate);

  // KPI 2 & 3: Prediksi t+1 & Perubahan Prediksi
  if (nextDay) {
    const diffUsd = nextDay.pred_close - state.lastActualClose;
    const diffPct = (diffUsd / state.lastActualClose) * 100;

    document.getElementById("kpiNextPrice").textContent = fmtUSD(nextDay.pred_close, 2);
    document.getElementById("kpiNextDate").textContent = fmtDateShort(nextDay.date);
    document.getElementById("kpiNextChangePct").textContent = fmtPct(diffPct, true);
    document.getElementById("kpiNextChangeUsd").textContent = fmtSignedUSD(diffUsd);

    const trendWrap = document.getElementById("kpiNextChangeWrap");
    if (diffUsd < 0) {
      trendWrap.style.color = "#E11D48";
      const icon = trendWrap.querySelector(".trend-icon");
      if (icon) {
        icon.innerHTML = `<polyline points="23 18 13.5 8.5 8.5 13.5 1 6"/><polyline points="17 18 23 18 23 12"/>`;
      }
    } else {
      trendWrap.style.color = "#007368";
    }
  }

  // Metrik uji Nov-Des 2025 (Ensemble & Baseline)
  const yTrue = state.test2025.map((r) => r.actual_close);
  const yWf = state.test2025.map((r) => r.pred_close);
  const yBase = state.test2025.map((r) => r.base_close);
  const low90 = state.test2025.map((r) => r.low90);
  const high90 = state.test2025.map((r) => r.high90);

  const regWf = calcRegressionMetrics(yTrue, yWf, low90, high90);
  const regBase = calcRegressionMetrics(yTrue, yBase);
  const cls = calcClassificationMetrics(state.test2025);

  // KPI 4: MAPE Uji & Baseline
  document.getElementById("kpiTestMape").textContent = fmtPct(regWf.mape);
  document.getElementById("kpiBaselineMape").textContent = `Baseline: ${fmtPct(regBase.mape)}`;

  // Ringkasan Proyeksi (Samping Kanan)
  if (futureList[6]) {
    document.getElementById("sumProj7d").textContent = fmtUSD(futureList[6].pred_close, 2);
  }
  if (futureList[29]) {
    document.getElementById("sumProj30d").textContent = fmtUSD(futureList[29].pred_close, 2);
  }
  if (futureList[89]) {
    document.getElementById("sumProj90d").textContent = fmtUSD(futureList[89].pred_close, 2);
  }
  if (nextDay) {
    document.getElementById("sumInterval1d").textContent =
      `${fmtUSD(nextDay.low90)} – ${fmtUSD(nextDay.high90)}`;
  }

  // Baris 3 Kiri: Evaluasi Model Ringkas
  document.getElementById("miniMapeEnsemble").textContent = fmtPct(regWf.mape);
  document.getElementById("miniMapeBaseline").textContent = fmtPct(regBase.mape);
  document.getElementById("kpiTestR2").textContent = regWf.r2.toFixed(4);
  document.getElementById("kpiTestF1").textContent = fmtPct(cls.f1W);

  // Baris 3 Kanan: Catatan Forecasting Dinamis
  const noteEl = document.getElementById("forecastNoteText");
  if (regWf.mape > regBase.mape) {
    noteEl.textContent = "Model belum mengungguli baseline.";
  } else {
    noteEl.textContent = "Model mengungguli naive baseline.";
  }

  renderOverviewTrendChart();
}

function renderOverviewTrendChart() {
  const ctx = document.getElementById("overviewTrendChart");
  if (state.charts.overviewTrend) state.charts.overviewTrend.destroy();

  const histDays = Number(state.overviewRange) || 90;
  // Proporsi proyeksi ke depan agar grafik seimbang dan mudah dibaca
  const futDays = histDays <= 7 ? 7 : histDays <= 30 ? 14 : histDays <= 90 ? 30 : 90;

  const histSlice = state.daily.slice(-histDays);
  const futureList = state.forecast.filter((r) => r.type === "future_projection");
  const futSlice = futureList.slice(0, futDays);

  const rawDates = [...histSlice.map((r) => r.date), ...futSlice.map((r) => r.date)];
  const labels = rawDates.map(fmtChartLabel);
  const splitIndex = histSlice.length - 1;

  const actualData = [...histSlice.map((r) => r.close), ...futSlice.map(() => null)];
  const padNulls = Array(Math.max(histSlice.length - 1, 0)).fill(null);

  const predData = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.pred_close)];
  const lowData = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.low90)];
  const highData = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.high90)];

  state.charts.overviewTrend = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Batas Atas 90%",
          data: highData,
          borderColor: "transparent",
          pointRadius: 0,
          fill: false,
          tension: 0.15,
        },
        {
          label: "Interval 90%",
          data: lowData,
          borderColor: "transparent",
          backgroundColor: "rgba(242, 153, 74, 0.22)",
          pointRadius: 0,
          fill: "-1",
          tension: 0.15,
        },
        {
          label: "Aktual",
          data: actualData,
          borderColor: "#00897B",
          borderWidth: 2.3,
          pointRadius: 0,
          tension: 0.15,
        },
        {
          label: "Prediksi",
          data: predData,
          borderColor: "#E67E22",
          borderWidth: 2.5,
          borderDash: [3, 5],
          pointRadius: 0,
          tension: 0.15,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: {
        padding: { top: 24 },
      },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false }, // Menggunakan legend kustom di bawah grafik
        lastDataLine: { index: splitIndex },
        tooltip: {
          callbacks: {
            label: (c) => {
              if (c.dataset.label === "Batas Atas 90%") return null;
              if (c.dataset.label === "Interval 90%") {
                const lo = lowData[c.dataIndex];
                const hi = highData[c.dataIndex];
                if (lo === null || hi === null) return null;
                return `Interval 90%: ${fmtUSD(lo)} – ${fmtUSD(hi)}`;
              }
              return `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}`;
            },
          },
        },
      },
      scales: {
        x: {
          grid: { display: false },
          ticks: { maxTicksLimit: 9, font: { size: 11 }, color: "#475569" },
        },
        y: {
          title: {
            display: true,
            text: "Harga (USD)",
            color: "#334155",
            font: { size: 12, weight: "600" },
          },
          grid: { color: "#E2E8F0" },
          ticks: {
            font: { size: 11 },
            color: "#475569",
            callback: (val) => "$" + Number(val).toLocaleString("en-US"),
          },
        },
      },
    },
    plugins: [lastDataLinePlugin],
  });
}

// ---------------- MENU 2: PREDIKSI TANGGAL CERDAS ----------------
function renderInteractiveForecast() {
  const dateStr = state.selectedDate;
  const horizonDays = Number(document.getElementById("horizonSelect").value);

  const titleEl = document.getElementById("resHeaderTitle");
  const descEl = document.getElementById("resHeaderDesc");
  const badgeEl = document.getElementById("resStatusBadge");
  const gridEl = document.getElementById("resMetricsGrid");

  const dailyRow = state.dailyMap.get(dateStr);
  const testRow = state.testMap.get(dateStr);
  const fcRow = state.forecastMap.get(dateStr);

  // KASUS 1: Tanggal uji Nov–Des 2025
  if (testRow) {
    const v = getVerdict(testRow.ape_pct);
    titleEl.textContent = `Evaluasi Tanggal Uji: ${dateStr}`;
    descEl.textContent = "Tanggal ini sudah berlalu (Data Uji Nov–Des 2025). Menampilkan perbandingan Prediksi vs Fakta Aktual.";
    badgeEl.className = `status-badge ${v.cls}`;
    badgeEl.textContent = `${v.label} (APE ${testRow.ape_pct.toFixed(2)}%)`;

    gridEl.innerHTML = `
      <div class="res-box primary">
        <span>Harga Prediksi Model</span>
        <strong>${fmtUSD(testRow.pred_close, 2)}</strong>
        <small>Return Prediksi: ${fmtPct(testRow.pred_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Harga Aktual (Fakta Lapangan)</span>
        <strong>${fmtUSD(testRow.actual_close, 2)}</strong>
        <small>Return Aktual: ${fmtPct(testRow.actual_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Selisih ($ &amp; %)</span>
        <strong>${fmtSignedUSD(testRow.diff_usd)}</strong>
        <small>Error Absolut (APE): ${testRow.ape_pct.toFixed(2)}%</small>
      </div>
      <div class="res-box">
        <span>Ketepatan Arah &amp; Interval 90%</span>
        <strong>${testRow.dir_match ? "Arah Tepat" : "Arah Berlawanan"}</strong>
        <small>${fmtUSD(testRow.low90)} – ${fmtUSD(testRow.high90)}</small>
      </div>
    `;
    renderInteractiveChartPast(dateStr);
    return;
  }

  // KASUS 2: Tanggal historis 2026 dengan prediksi walk-forward
  if (dailyRow && fcRow) {
    const prevIdx = dailyRow._idx - 1;
    const prevClose = prevIdx >= 0 ? state.daily[prevIdx].close : fcRow.base_close;
    const actualRetPct = ((dailyRow.close - prevClose) / prevClose) * 100;
    const diffUsd = fcRow.pred_close - dailyRow.close;
    const ape = (Math.abs(diffUsd) / dailyRow.close) * 100;
    const dirMatch = (fcRow.pred_ret_pct >= 0 && actualRetPct >= 0) || (fcRow.pred_ret_pct < 0 && actualRetPct < 0);
    const v = getVerdict(ape);

    titleEl.textContent = `Validasi Tanggal Historis: ${dateStr}`;
    descEl.textContent = "Tanggal ini sudah berlalu. Menampilkan perbandingan Prediksi Walk-Forward vs Fakta Aktual dari dataset Kaggle.";
    badgeEl.className = `status-badge ${v.cls}`;
    badgeEl.textContent = `${v.label} (APE ${ape.toFixed(2)}%)`;

    gridEl.innerHTML = `
      <div class="res-box primary">
        <span>Harga Prediksi Walk-Forward</span>
        <strong>${fmtUSD(fcRow.pred_close, 2)}</strong>
        <small>Return Prediksi: ${fmtPct(fcRow.pred_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Harga Aktual (Fakta Lapangan)</span>
        <strong>${fmtUSD(dailyRow.close, 2)}</strong>
        <small>Return Aktual: ${fmtPct(actualRetPct, true)}</small>
      </div>
      <div class="res-box">
        <span>Selisih ($ &amp; %)</span>
        <strong>${fmtSignedUSD(diffUsd)}</strong>
        <small>Error Absolut (APE): ${ape.toFixed(2)}%</small>
      </div>
      <div class="res-box">
        <span>Ketepatan Arah &amp; Interval 90%</span>
        <strong>${dirMatch ? "Arah Tepat" : "Arah Berlawanan"}</strong>
        <small>${fmtUSD(fcRow.low90)} – ${fmtUSD(fcRow.high90)}</small>
      </div>
    `;
    renderInteractiveChartPast(dateStr);
    return;
  }

  // KASUS 3: Tanggal historis sebelum Nov 2025
  if (dailyRow) {
    const prevIdx = dailyRow._idx - 1;
    const prevClose = prevIdx >= 0 ? state.daily[prevIdx].close : dailyRow.open;
    const retPct = ((dailyRow.close - prevClose) / prevClose) * 100;
    const phase = dateStr >= "2025-01-01" ? "Data Latih (Jan–Okt 2025)" : "Data Historis Pra-Latih";

    titleEl.textContent = `Catatan Historis: ${dateStr}`;
    descEl.textContent = `Tanggal ini termasuk kelompok ${phase}. Menampilkan fakta harga aktual pada hari tersebut.`;
    badgeEl.className = "status-badge neutral";
    badgeEl.textContent = phase;

    gridEl.innerHTML = `
      <div class="res-box primary">
        <span>Harga Close Aktual</span>
        <strong>${fmtUSD(dailyRow.close, 2)}</strong>
        <small>Perubahan Harian: ${fmtPct(retPct, true)}</small>
      </div>
      <div class="res-box">
        <span>Open / High / Low</span>
        <strong>${fmtUSD(dailyRow.open)}</strong>
        <small>H: ${fmtUSD(dailyRow.high)} • L: ${fmtUSD(dailyRow.low)}</small>
      </div>
      <div class="res-box">
        <span>Volume Transaksi (BTC)</span>
        <strong>${Number(dailyRow.volume).toLocaleString("en-US", { maximumFractionDigits: 2 })}</strong>
        <small>Agregasi harian UTC</small>
      </div>
      <div class="res-box">
        <span>Status Evaluasi</span>
        <strong>Data Historis</strong>
        <small>Pilih ≥ 2025-11-01 untuk uji prediksi</small>
      </div>
    `;
    renderInteractiveChartPast(dateStr);
    return;
  }

  // KASUS 4: Tanggal masa mendatang (proyeksi)
  if (fcRow) {
    const diffFromLast = fcRow.pred_close - state.lastActualClose;
    const pctFromLast = (diffFromLast / state.lastActualClose) * 100;

    const prev30Idx = Math.max(0, state.daily.length - 31);
    const prev30Close = state.daily[prev30Idx].close;
    const trend30Pct = ((state.lastActualClose - prev30Close) / prev30Close) * 100;

    const daysAhead = Math.round(
      (new Date(dateStr + "T00:00:00Z") - new Date(state.lastActualDate + "T00:00:00Z")) / 86400000
    );

    titleEl.textContent = `Proyeksi Harga Masa Depan: ${dateStr}`;
    descEl.textContent = `Tanggal ini belum terjadi (+${daysAhead} hari setelah data aktual terakhir ${state.lastActualDate}), sehingga belum ada perbandingan fakta aktual.`;
    badgeEl.className = "status-badge warn";
    badgeEl.textContent = `Proyeksi +${daysAhead} Hari`;

    gridEl.innerHTML = `
      <div class="res-box future">
        <span>Proyeksi Harga (${dateStr})</span>
        <strong>${fmtUSD(fcRow.pred_close, 2)}</strong>
        <small>Estimasi perubahan harian: ${fmtPct(fcRow.pred_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Dibandingkan Close Terakhir</span>
        <strong>${fmtSignedUSD(diffFromLast)} (${fmtPct(pctFromLast, true)})</strong>
        <small>Close ${state.lastActualDate}: ${fmtUSD(state.lastActualClose, 2)}</small>
      </div>
      <div class="res-box">
        <span>Rentang Ketidakpastian (90%)</span>
        <strong>${fmtUSD(fcRow.low90)} – ${fmtUSD(fcRow.high90)}</strong>
        <small>Melebar seiring horizon waktu (√h)</small>
      </div>
      <div class="res-box">
        <span>Tren 30 Hari Sebelumnya</span>
        <strong>${fmtPct(trend30Pct, true)}</strong>
        <small>Dari ${fmtUSD(prev30Close)} → ${fmtUSD(state.lastActualClose)}</small>
      </div>
    `;
    renderInteractiveChartFuture(dateStr, horizonDays);
  }
}

function renderInteractiveChartPast(centerDate) {
  const ctx = document.getElementById("interactiveForecastChart");
  if (state.charts.interactive) state.charts.interactive.destroy();

  const row = state.dailyMap.get(centerDate);
  const idx = row ? row._idx : state.daily.length - 1;
  const start = Math.max(0, idx - 25);
  const end = Math.min(state.daily.length, idx + 26);
  const slice = state.daily.slice(start, end);

  const labels = slice.map((r) => r.date);
  const actuals = slice.map((r) => r.close);
  const preds = slice.map((r) => {
    if (state.testMap.has(r.date)) return state.testMap.get(r.date).pred_close;
    if (state.forecastMap.has(r.date)) return state.forecastMap.get(r.date).pred_close;
    return null;
  });

  const pointRadii = slice.map((r) => (r.date === centerDate ? 6 : 0));

  const datasets = [
    {
      label: "Harga Aktual (USD)",
      data: actuals,
      borderColor: "#00897B",
      borderWidth: 2.3,
      pointRadius: pointRadii,
      pointBackgroundColor: "#E67E22",
      tension: 0.15,
    },
  ];
  if (preds.some((v) => v !== null)) {
    datasets.push({
      label: "Prediksi Model (USD)",
      data: preds,
      borderColor: "#0F172A",
      borderWidth: 1.8,
      borderDash: [5, 4],
      pointRadius: pointRadii,
      pointBackgroundColor: "#0F172A",
      tension: 0.15,
    });
  }

  state.charts.interactive = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top" },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
        y: { grid: { color: "#E2E8F0" }, ticks: { callback: (v) => "$" + Number(v).toLocaleString("en-US") } },
      },
    },
  });
}

function renderInteractiveChartFuture(targetDate, horizonDays) {
  const ctx = document.getElementById("interactiveForecastChart");
  if (state.charts.interactive) state.charts.interactive.destroy();

  const histTail = state.daily.slice(-60);
  const futureList = state.forecast.filter((r) => r.type === "future_projection");
  const targetIdx = futureList.findIndex((r) => r.date === targetDate);
  const count = Math.max(horizonDays, targetIdx >= 0 ? targetIdx + 1 : horizonDays);
  const futSlice = futureList.slice(0, count);

  const labels = [...histTail.map((r) => r.date), ...futSlice.map((r) => r.date)];
  const splitIndex = histTail.length - 1;
  const histSeries = [...histTail.map((r) => r.close), ...futSlice.map(() => null)];

  const padNulls = Array(Math.max(histTail.length - 1, 0)).fill(null);
  const predSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.pred_close)];
  const lowSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.low90)];
  const highSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.high90)];

  state.charts.interactive = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        {
          label: "Historis 60 Hari Terakhir",
          data: histSeries,
          borderColor: "#00897B",
          borderWidth: 2.2,
          pointRadius: 0,
          tension: 0.15,
        },
        {
          label: "Batas Atas Interval 90%",
          data: highSeries,
          borderColor: "transparent",
          pointRadius: 0,
          fill: false,
        },
        {
          label: "Proyeksi Masa Depan",
          data: predSeries,
          borderColor: "#E67E22",
          borderWidth: 2.4,
          borderDash: [3, 5],
          pointRadius: labels.map((d) => (d === targetDate ? 6 : 0)),
          pointBackgroundColor: "#E11D48",
          tension: 0.15,
        },
        {
          label: "Batas Bawah Interval 90%",
          data: lowSeries,
          borderColor: "transparent",
          backgroundColor: "rgba(242, 153, 74, 0.22)",
          pointRadius: 0,
          fill: "-2",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 24 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          labels: { filter: (item) => !item.text.includes("Batas") },
        },
        lastDataLine: { index: splitIndex },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
        y: { grid: { color: "#E2E8F0" }, ticks: { callback: (v) => "$" + Number(v).toLocaleString("en-US") } },
      },
    },
    plugins: [lastDataLinePlugin],
  });
}

function renderMilestoneTable() {
  const futureList = state.forecast.filter((r) => r.type === "future_projection");
  const steps = [
    { label: "1 Hari (t+1)", idx: 0 },
    { label: "7 Hari (1 Minggu)", idx: 6 },
    { label: "30 Hari (1 Bulan)", idx: 29 },
    { label: "90 Hari (3 Bulan)", idx: 89 },
    { label: "1 Tahun (365 Hari)", idx: 364 },
    { label: "3 Tahun", idx: 1094 },
    { label: "5 Tahun", idx: futureList.length - 1 },
  ];

  const tbody = document.getElementById("milestoneTableBody");
  tbody.innerHTML = steps
    .filter((s) => futureList[s.idx])
    .map((s) => {
      const r = futureList[s.idx];
      const chgPct = ((r.pred_close - state.lastActualClose) / state.lastActualClose) * 100;
      return `
        <tr>
          <td><strong>${s.label}</strong></td>
          <td><a class="date-jump" onclick="jumpToForecastDate('${r.date}')">${r.date}</a></td>
          <td><strong>${fmtUSD(r.pred_close, 2)}</strong></td>
          <td>${fmtPct(chgPct, true)}</td>
          <td>${fmtUSD(r.low90, 2)}</td>
          <td>${fmtUSD(r.high90, 2)}</td>
        </tr>
      `;
    })
    .join("");
}

window.jumpToForecastDate = function (dateStr) {
  state.selectedDate = dateStr;
  document.getElementById("forecastDateInput").value = dateStr;
  switchTab("forecast");
  renderInteractiveForecast();
};

// ---------------- MENU 3: EVALUASI MODEL ----------------
function renderEvaluationMenu() {
  const yTrue = state.test2025.map((r) => r.actual_close);
  const yWf = state.test2025.map((r) => r.pred_close);
  const ySt = state.test2025.map((r) => r.static_pred);
  const yNv = state.test2025.map((r) => r.base_close);
  const low = state.test2025.map((r) => r.low90);
  const high = state.test2025.map((r) => r.high90);

  const mWf = calcRegressionMetrics(yTrue, yWf, low, high);
  const mSt = calcRegressionMetrics(yTrue, ySt);
  const mNv = calcRegressionMetrics(yTrue, yNv);

  document.getElementById("evalRegTableBody").innerHTML = `
    <tr>
      <td><strong>Walk-Forward Ensemble</strong></td>
      <td>${fmtUSD(mWf.mae, 2)}</td>
      <td>${fmtUSD(mWf.rmse, 2)}</td>
      <td><strong>${mWf.mape.toFixed(2)}%</strong></td>
      <td>${mWf.r2.toFixed(4)}</td>
      <td>${mWf.cov90.toFixed(1)}%</td>
    </tr>
    <tr>
      <td>Static Ensemble (Jan–Okt)</td>
      <td>${fmtUSD(mSt.mae, 2)}</td>
      <td>${fmtUSD(mSt.rmse, 2)}</td>
      <td>${mSt.mape.toFixed(2)}%</td>
      <td>${mSt.r2.toFixed(4)}</td>
      <td>—</td>
    </tr>
    <tr>
      <td>Naive Baseline (Harga H-1)</td>
      <td>${fmtUSD(mNv.mae, 2)}</td>
      <td>${fmtUSD(mNv.rmse, 2)}</td>
      <td>${mNv.mape.toFixed(2)}%</td>
      <td>${mNv.r2.toFixed(4)}</td>
      <td>—</td>
    </tr>
  `;

  const cls = calcClassificationMetrics(state.test2025);
  document.getElementById("evalClsTableBody").innerHTML = `
    <tr>
      <td><strong>Naik (Return ≥ 0)</strong> [${cls.naik.support}h]</td>
      <td>—</td>
      <td>${cls.naik.precision.toFixed(2)}%</td>
      <td>${cls.naik.recall.toFixed(2)}%</td>
      <td>${cls.naik.f1.toFixed(2)}%</td>
    </tr>
    <tr>
      <td><strong>Turun (Return &lt; 0)</strong> [${cls.turun.support}h]</td>
      <td>—</td>
      <td>${cls.turun.precision.toFixed(2)}%</td>
      <td>${cls.turun.recall.toFixed(2)}%</td>
      <td>${cls.turun.f1.toFixed(2)}%</td>
    </tr>
    <tr>
      <td><strong>Rata-Rata Tertimbang</strong></td>
      <td><strong>${cls.accuracy.toFixed(2)}%</strong></td>
      <td><strong>${cls.precW.toFixed(2)}%</strong></td>
      <td><strong>${cls.recW.toFixed(2)}%</strong></td>
      <td><strong>${cls.f1W.toFixed(2)}%</strong></td>
    </tr>
  `;

  document.getElementById("confusionMatrixGrid").innerHTML = `
    <div class="cm-cell ok"><span>True Negative (Turun → Turun)</span><strong>${cls.cm.tn} hari</strong></div>
    <div class="cm-cell bad"><span>False Positive (Turun → Naik)</span><strong>${cls.cm.fp} hari</strong></div>
    <div class="cm-cell warn"><span>False Negative (Naik → Turun)</span><strong>${cls.cm.fn} hari</strong></div>
    <div class="cm-cell ok"><span>True Positive (Naik → Naik)</span><strong>${cls.cm.tp} hari</strong></div>
  `;

  renderEvalErrorChart();
  renderEvalDetailTable();
}

function renderEvalErrorChart() {
  const ctx = document.getElementById("evalErrorBarChart");
  if (state.charts.evalError) state.charts.evalError.destroy();

  const labels = state.test2025.map((r) => r.date);
  const errs = state.test2025.map((r) => ((r.pred_close - r.actual_close) / r.actual_close) * 100);
  const colors = state.test2025.map((r) =>
    r.ape_pct <= 1.5 ? "#00897B" : r.ape_pct <= 3.0 ? "#F59E0B" : "#E11D48"
  );

  state.charts.evalError = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [{ label: "Selisih Prediksi (%)", data: errs, backgroundColor: colors, borderRadius: 3 }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: { callbacks: { label: (c) => `Deviasi: ${fmtPct(c.parsed.y, true)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 12 } },
        y: { grid: { color: "#E2E8F0" }, ticks: { callback: (v) => v + "%" } },
      },
    },
  });
}

function renderEvalDetailTable() {
  let rows = [...state.test2025].reverse();
  if (state.evalFilter !== "all") {
    rows = rows.filter((r) => r.verdict === state.evalFilter);
  }
  if (state.evalSearch) {
    rows = rows.filter((r) => r.date.includes(state.evalSearch));
  }

  document.getElementById("evalDetailTableBody").innerHTML = rows
    .map((r) => {
      const v = getVerdict(r.ape_pct);
      return `
        <tr>
          <td><a class="date-jump" onclick="jumpToForecastDate('${r.date}')">${r.date}</a></td>
          <td>${fmtUSD(r.base_close, 2)}</td>
          <td>${fmtUSD(r.actual_close, 2)}</td>
          <td>${fmtUSD(r.pred_close, 2)}</td>
          <td>${fmtSignedUSD(r.diff_usd)}</td>
          <td>${r.ape_pct.toFixed(2)}%</td>
          <td>${fmtUSD(r.low90)} – ${fmtUSD(r.high90)}</td>
          <td>${r.dir_match ? "Tepat" : "Melenceng"}</td>
          <td><span class="status-badge ${v.cls}">${r.verdict}</span></td>
        </tr>
      `;
    })
    .join("");
}

window.addEventListener("DOMContentLoaded", initApp);