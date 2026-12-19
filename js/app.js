/* ==========================================================================
   BITCOIN DAILY FORECASTING DASHBOARD — STATIC CLIENT-SIDE APP (GITHUB PAGES)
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
  overviewRange: "2025_2026",
  evalFilter: "all",
  evalSearch: "",
  charts: {},
};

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
      `Data Historis: ${state.minHistDate} s/d ${state.lastActualDate} (${state.daily.length.toLocaleString("id-ID")} hari) • Latih: Jan–Okt 2025 • Uji: Nov–Des 2025`;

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

  // Menu 1: Pilihan rentang grafik overview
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
  const prevDaily = state.daily[state.daily.length - 2];
  const dayChgPct = prevDaily ? ((state.lastActualClose - prevDaily.close) / prevDaily.close) * 100 : 0;

  document.getElementById("kpiLatestPrice").textContent = fmtUSD(state.lastActualClose, 2);
  document.getElementById("kpiLatestMeta").textContent =
    `Tanggal ${state.lastActualDate} (${fmtPct(dayChgPct, true)} vs H-1)`;

  const yTrue = state.test2025.map((r) => r.actual_close);
  const yPred = state.test2025.map((r) => r.pred_close);
  const low90 = state.test2025.map((r) => r.low90);
  const high90 = state.test2025.map((r) => r.high90);
  const reg = calcRegressionMetrics(yTrue, yPred, low90, high90);
  const cls = calcClassificationMetrics(state.test2025);

  document.getElementById("kpiTestMape").textContent = fmtPct(reg.mape);
  document.getElementById("kpiTestMaeRmse").textContent =
    `MAE: ${fmtUSD(reg.mae)} • RMSE: ${fmtUSD(reg.rmse)}`;

  document.getElementById("kpiTestR2").textContent = reg.r2.toFixed(4);
  document.getElementById("kpiTestCov").textContent =
    `Cakupan Interval 90%: ${reg.cov90.toFixed(1)}%`;

  document.getElementById("kpiTestF1").textContent = fmtPct(cls.f1W);
  document.getElementById("kpiTestPrecRec").textContent =
    `Precision: ${cls.precW.toFixed(1)}% • Recall: ${cls.recW.toFixed(1)}%`;

  renderOverviewTrendChart();
  renderOverviewMonthlyChart();
  renderOverviewAccuracyDonut();
}

function renderOverviewTrendChart() {
  const ctx = document.getElementById("overviewTrendChart");
  if (state.charts.overviewTrend) state.charts.overviewTrend.destroy();

  let labels = [];
  let actualData = [];
  let predData = [];
  let projData = [];

  if (state.overviewRange === "test_2025") {
    labels = state.test2025.map((r) => r.date);
    actualData = state.test2025.map((r) => r.actual_close);
    predData = state.test2025.map((r) => r.pred_close);
  } else if (state.overviewRange === "2025_2026") {
    const slice = state.daily.filter((r) => r.date >= "2025-01-01");
    labels = slice.map((r) => r.date);
    actualData = slice.map((r) => r.close);
    predData = slice.map((r) => {
      if (state.testMap.has(r.date)) return state.testMap.get(r.date).pred_close;
      if (state.forecastMap.has(r.date)) return state.forecastMap.get(r.date).pred_close;
      return null;
    });
  } else if (state.overviewRange === "with_1y") {
    const slice = state.daily.filter((r) => r.date >= "2025-11-01");
    const futSlice = state.forecast.filter((r) => r.type === "future_projection").slice(0, 365);
    labels = [...slice.map((r) => r.date), ...futSlice.map((r) => r.date)];
    actualData = [...slice.map((r) => r.close), ...futSlice.map(() => null)];
    predData = [
      ...slice.map((r) => {
        if (state.testMap.has(r.date)) return state.testMap.get(r.date).pred_close;
        if (state.forecastMap.has(r.date)) return state.forecastMap.get(r.date).pred_close;
        return null;
      }),
      ...futSlice.map(() => null),
    ];
    projData = [...slice.map(() => null), ...futSlice.map((r) => r.pred_close)];
  } else {
    // Sampling tiap 3 hari untuk rentang 10 tahun agar render ringan di browser
    const sampled = state.daily.filter((_, idx) => idx % 3 === 0 || idx === state.daily.length - 1);
    labels = sampled.map((r) => r.date);
    actualData = sampled.map((r) => r.close);
  }

  const datasets = [
    {
      label: "Harga Aktual (USD)",
      data: actualData,
      borderColor: "#0D9488",
      backgroundColor: "rgba(13, 148, 136, 0.08)",
      borderWidth: 2,
      pointRadius: 0,
      fill: state.overviewRange === "all_hist",
      tension: 0.15,
    },
  ];

  if (predData.some((v) => v !== null)) {
    datasets.push({
      label: "Prediksi Walk-Forward (USD)",
      data: predData,
      borderColor: "#0F172A",
      borderWidth: 1.7,
      borderDash: [5, 4],
      pointRadius: 0,
      tension: 0.15,
    });
  }

  if (projData.some((v) => v !== null)) {
    datasets.push({
      label: "Proyeksi 1 Tahun ke Depan (USD)",
      data: projData,
      borderColor: "#D97706",
      borderWidth: 2,
      borderDash: [6, 4],
      pointRadius: 0,
      tension: 0.15,
    });
  }

  state.charts.overviewTrend = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", labels: { boxWidth: 14, font: { size: 11 } } },
        tooltip: {
          callbacks: {
            label: (c) => `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}`,
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10, font: { size: 11 } } },
        y: {
          grid: { color: "#E2E8F0" },
          ticks: {
            font: { size: 11 },
            callback: (val) => "$" + Number(val).toLocaleString("en-US"),
          },
        },
      },
    },
  });
}

function renderOverviewMonthlyChart() {
  const ctx = document.getElementById("overviewMonthlyChart");
  if (state.charts.overviewMonthly) state.charts.overviewMonthly.destroy();

  const monthNames = ["Jan", "Feb", "Mar", "Apr", "Mei", "Jun", "Jul", "Agu", "Sep", "Okt", "Nov", "Des"];
  const groups = Array.from({ length: 12 }, () => []);
  state.daily.forEach((r) => {
    if (r.date.startsWith("2025-")) {
      const m = Number(r.date.slice(5, 7)) - 1;
      groups[m].push(r.close);
    }
  });
  const avgs = groups.map((arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0));
  const colors = monthNames.map((_, idx) => (idx < 10 ? "#64748B" : "#0D9488"));

  state.charts.overviewMonthly = new Chart(ctx, {
    type: "bar",
    data: {
      labels: monthNames,
      datasets: [
        {
          label: "Rata-rata Close 2025",
          data: avgs,
          backgroundColor: colors,
          borderRadius: 4,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (c) => {
              const split = c.dataIndex < 10 ? "Data Latih" : "Data Uji";
              return `${split} • Rata-rata: ${fmtUSD(c.parsed.y, 2)}`;
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false } },
        y: {
          grid: { color: "#E2E8F0" },
          ticks: { callback: (v) => "$" + Number(v).toLocaleString("en-US") },
        },
      },
    },
  });
}

function renderOverviewAccuracyDonut() {
  const ctx = document.getElementById("overviewAccuracyDonut");
  if (state.charts.overviewDonut) state.charts.overviewDonut.destroy();

  const cOk = state.test2025.filter((r) => r.ape_pct <= 1.5).length;
  const cWarn = state.test2025.filter((r) => r.ape_pct > 1.5 && r.ape_pct <= 3.0).length;
  const cBad = state.test2025.filter((r) => r.ape_pct > 3.0).length;
  const tot = state.test2025.length || 1;

  state.charts.overviewDonut = new Chart(ctx, {
    type: "doughnut",
    data: {
      labels: ["Akurat (≤1.5%)", "Cukup Dekat (1.5–3%)", "Meleset (>3%)"],
      datasets: [
        {
          data: [cOk, cWarn, cBad],
          backgroundColor: ["#0D9488", "#F59E0B", "#E11D48"],
          borderWidth: 2,
          borderColor: "#FFFFFF",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: "62%",
      plugins: { legend: { display: false } },
    },
  });

  document.getElementById("overviewAccuracyStats").innerHTML = `
    <div class="donut-stat-row">
      <span><i class="dot" style="background:#0D9488;"></i>Akurat (APE ≤ 1.5%)</span>
      <strong>${cOk} hari (${((cOk / tot) * 100).toFixed(1)}%)</strong>
    </div>
    <div class="donut-stat-row">
      <span><i class="dot" style="background:#F59E0B;"></i>Cukup Dekat (1.5–3%)</span>
      <strong>${cWarn} hari (${((cWarn / tot) * 100).toFixed(1)}%)</strong>
    </div>
    <div class="donut-stat-row">
      <span><i class="dot" style="background:#E11D48;"></i>Meleset (&gt; 3%)</span>
      <strong>${cBad} hari (${((cBad / tot) * 100).toFixed(1)}%)</strong>
    </div>
  `;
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

  // KASUS 1: Tanggal sudah berlalu & masuk periode uji Nov–Des 2025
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

  // KASUS 2: Tanggal sudah berlalu di 2026 (ada fakta di btc_daily.csv DAN prediksi walk-forward di forecast.csv)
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

  // KASUS 3: Tanggal historis sebelum Nov 2025 (periode historis / training)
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

  // KASUS 4: Tanggal BELUM TERLEWAT (Masa Mendatang -> Proyeksi dari forecast.csv)
  if (fcRow) {
    const diffFromLast = fcRow.pred_close - state.lastActualClose;
    const pctFromLast = (diffFromLast / state.lastActualClose) * 100;

    // Hitung tren 30 hari terakhir sebelum tanggal observasi terakhir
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
      borderColor: "#0D9488",
      borderWidth: 2.3,
      pointRadius: pointRadii,
      pointBackgroundColor: "#D97706",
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
  const histSeries = [...histTail.map((r) => r.close), ...futSlice.map(() => null)];

  // Sambungkan garis proyeksi dari harga penutupan terakhir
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
          borderColor: "#0D9488",
          borderWidth: 2.2,
          pointRadius: 0,
          tension: 0.15,
        },
        {
          label: "Batas Atas Interval 90%",
          data: highSeries,
          borderColor: "rgba(217, 119, 6, 0.25)",
          borderWidth: 1,
          pointRadius: 0,
          fill: false,
        },
        {
          label: "Proyeksi Masa Depan",
          data: predSeries,
          borderColor: "#D97706",
          borderWidth: 2.2,
          borderDash: [5, 4],
          pointRadius: labels.map((d) => (d === targetDate ? 6 : 0)),
          pointBackgroundColor: "#E11D48",
          tension: 0.15,
        },
        {
          label: "Batas Bawah Interval 90%",
          data: lowSeries,
          borderColor: "rgba(217, 119, 6, 0.25)",
          backgroundColor: "rgba(245, 158, 11, 0.14)",
          borderWidth: 1,
          pointRadius: 0,
          fill: "-2",
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: {
          position: "top",
          labels: { filter: (item) => !item.text.includes("Batas") },
        },
        tooltip: { callbacks: { label: (c) => `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}` } },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
        y: { grid: { color: "#E2E8F0" }, ticks: { callback: (v) => "$" + Number(v).toLocaleString("en-US") } },
      },
    },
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
    r.ape_pct <= 1.5 ? "#0D9488" : r.ape_pct <= 3.0 ? "#F59E0B" : "#E11D48"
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
