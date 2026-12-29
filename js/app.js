/* ==========================================================================
   BITCOIN FORECASTING DASHBOARD — ARIMA / SARIMA (STATIC GITHUB PAGES)
   Membaca data/btc_daily.csv, data/test_results.csv, data/forecast.csv,
   dan data/model_summary.json secara dinamis via fetch().
   ========================================================================== */

const state = {
  daily: [],
  dailyMap: new Map(),
  testRows: [],
  testMap: new Map(),
  forecast: [],
  forecastMap: new Map(),
  summary: null,
  lastActualDate: null,
  lastActualClose: 0,
  minHistDate: null,
  maxForecastDate: null,
  selectedDate: "2025-11-15",
  overviewRange: "90",
  evalScheme: "rolling",
  splitView: "full",
  acfSeries: "acf",
  candFamily: "arima",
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
      const key = headers[j];
      const raw = vals[j] !== undefined ? vals[j].trim() : "";
      if (j === 0 || key === "date" || key === "verdict" || key === "type") {
        obj[key] = raw;
      } else {
        const num = Number(raw);
        obj[key] = Number.isNaN(num) ? raw : num;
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

// ---------------- Plugin Chart.js: Garis Vertikal Penanda ----------------
const verticalMarkerPlugin = {
  id: "verticalMarker",
  afterDatasetsDraw(chart, args, pluginOptions) {
    const idx = pluginOptions ? pluginOptions.index : null;
    if (idx === null || idx === undefined || idx < 0) return;
    const textLabel = pluginOptions.label || "Data terakhir";

    const { ctx, chartArea, scales } = chart;
    if (!chartArea || !scales || !scales.x) return;

    const xPos = scales.x.getPixelForValue(idx);
    const { top, bottom } = chartArea;

    ctx.save();
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = "#1E293B";
    ctx.lineWidth = 1.5;
    ctx.moveTo(xPos, top);
    ctx.lineTo(xPos, bottom);
    ctx.stroke();

    ctx.setLineDash([]);
    ctx.font = "600 11px Inter, Segoe UI, sans-serif";
    const textW = ctx.measureText(textLabel).width;
    const boxW = textW + 18;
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
    ctx.fillText(textLabel, boxX + boxW / 2, boxY + boxH / 2);
    ctx.restore();
  },
};

// Versi cache-buster agar browser & GitHub Pages selalu mengambil CSV/JSON terbaru
const DATA_VERSION = "20261229v6";

// ---------------- Inisialisasi & Muat Data ----------------
async function initApp() {
  const banner = document.getElementById("loadingBanner");
  try {
    const [dailyText, testText, forecastText, summaryJson] = await Promise.all([
      fetch(`data/btc_daily.csv?v=${DATA_VERSION}`, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/btc_daily.csv");
        return r.text();
      }),
      fetch(`data/test_results.csv?v=${DATA_VERSION}`, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/test_results.csv");
        return r.text();
      }),
      fetch(`data/forecast.csv?v=${DATA_VERSION}`, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/forecast.csv");
        return r.text();
      }),
      fetch(`data/model_summary.json?v=${DATA_VERSION}`, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error("Gagal memuat data/model_summary.json");
        return r.json();
      }),
    ]);

    state.daily = parseCSV(dailyText);
    state.testRows = parseCSV(testText);
    state.forecast = parseCSV(forecastText);
    state.summary = summaryJson;

    state.daily.forEach((r, idx) => {
      r._idx = idx;
      state.dailyMap.set(r.date, r);
    });
    state.testRows.forEach((r) => state.testMap.set(r.date, r));
    state.forecast.forEach((r) => state.forecastMap.set(r.date, r));

    const lastDaily = state.daily[state.daily.length - 1];
    state.lastActualDate = lastDaily.date;
    state.lastActualClose = lastDaily.close;
    state.minHistDate = state.daily[0].date;
    state.maxForecastDate = state.forecast[state.forecast.length - 1].date;

    const sel = state.summary.selected_model;
    document.getElementById("dataRangeSubtitle").textContent =
      `BTC/USD • ${sel.label} • Data ${state.summary.dataset.start_date} s/d ${state.summary.dataset.end_date}`;

    const dateInput = document.getElementById("forecastDateInput");
    dateInput.min = state.minHistDate;
    dateInput.max = state.maxForecastDate;
    const defaultSel = state.forecastMap.has("2026-01-01") ? "2026-01-01" : addDays(state.lastActualDate, 1);
    state.selectedDate = defaultSel;
    dateInput.value = defaultSel;

    document.getElementById("forecastLimitInfo").textContent =
      `Pilih tanggal historis (${state.minHistDate} s/d ${state.lastActualDate}) atau proyeksi (${state.summary.split.forecast_start} s/d ${state.maxForecastDate}).`;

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

  // Menu 3: Toggle skema evaluasi, view split, ACF/PACF, kandidat, filter tabel
  document.querySelectorAll("#evalSchemeGroup .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#evalSchemeGroup .chip-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.evalScheme = btn.dataset.scheme;
      renderEvalComparisonTable();
      renderEvalClassificationAndResid();
    });
  });

  document.querySelectorAll("#splitViewGroup .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#splitViewGroup .chip-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.splitView = btn.dataset.view;
      renderEvalSplitChart();
    });
  });

  document.querySelectorAll("#acfToggleGroup .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#acfToggleGroup .chip-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.acfSeries = btn.dataset.series;
      renderAcfPacfChart();
    });
  });

  document.querySelectorAll("#candFamilyGroup .chip-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll("#candFamilyGroup .chip-btn").forEach((b) => b.classList.remove("active"));
      btn.classList.add("active");
      state.candFamily = btn.dataset.family;
      renderCandidateTable();
    });
  });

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
  const s = state.summary;
  const sel = s.selected_model;
  const bestModel = s.models[sel.key];
  const mBest = bestModel.metrics_rolling;
  const mArima = s.models.arima.metrics_rolling;
  const mSarima = s.models.sarima.metrics_rolling;
  const mNaive = s.models.naive.metrics_rolling;
  const nextDay = state.forecast[0];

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

  // KPI 4: MAPE Uji Model Terbaik
  document.getElementById("kpiTestMape").textContent = fmtPct(mBest.mape);
  document.getElementById("kpiBaselineMape").textContent =
    `${sel.label} • Baseline: ${fmtPct(mNaive.mape)}`;

  // Ringkasan Proyeksi Samping Kanan
  document.getElementById("summaryModelLabel").textContent = `Model terpilih: ${sel.label}`;
  if (state.forecast[6]) document.getElementById("sumProj7d").textContent = fmtUSD(state.forecast[6].pred_close, 2);
  if (state.forecast[29]) document.getElementById("sumProj30d").textContent = fmtUSD(state.forecast[29].pred_close, 2);
  if (state.forecast[89]) document.getElementById("sumProj90d").textContent = fmtUSD(state.forecast[89].pred_close, 2);
  if (state.forecast[364]) document.getElementById("sumProj365d").textContent = fmtUSD(state.forecast[364].pred_close, 2);
  if (nextDay) {
    document.getElementById("sumInterval1d").textContent =
      `${fmtUSD(nextDay.low90)} – ${fmtUSD(nextDay.high90)}`;
  }

  // Baris 3 Kiri: Evaluasi Model Ringkas
  document.getElementById("miniModelBadge").textContent = `Terbaik: ${sel.label}`;
  document.getElementById("miniSarimaName").textContent = s.models.sarima.label;
  document.getElementById("miniArimaName").textContent = s.models.arima.label;
  document.getElementById("miniMapeSarima").textContent = fmtPct(mSarima.mape);
  document.getElementById("miniMapeArima").textContent = fmtPct(mArima.mape);
  document.getElementById("miniMapeBaseline").textContent = fmtPct(mNaive.mape);
  document.getElementById("kpiTestR2").textContent = mBest.r2.toFixed(4);
  document.getElementById("kpiTestF1").textContent = fmtPct(bestModel.direction_rolling.f1_weighted);

  // Baris 3 Kanan: Catatan Forecasting Dinamis
  document.getElementById("overviewPeriodText").textContent =
    `Train: ${fmtDateShort(s.split.train_start)} – ${fmtDateShort(s.split.train_end)} • Test: ${fmtDateShort(s.split.test_start)} – ${fmtDateShort(s.split.test_end)}`;

  const noteBox = document.getElementById("forecastNoteBox");
  const noteEl = document.getElementById("forecastNoteText");
  if (sel.beats_naive_rolling) {
    noteBox.classList.add("success");
    noteEl.textContent = `${sel.label} mengungguli ARIMA dan Naive Baseline pada evaluasi rolling (${fmtPct(mBest.mape)} vs ${fmtPct(mNaive.mape)}) serta static (${fmtPct(bestModel.metrics_static.mape)} vs ${fmtPct(s.models.naive.metrics_static.mape)}).`;
  } else {
    noteBox.classList.remove("success");
    noteEl.textContent = `${sel.label} mencatat MAPE ${fmtPct(mBest.mape)} pada pengujian Nov 2024 – Des 2025 (Naive Baseline: ${fmtPct(mNaive.mape)}).`;
  }

  renderOverviewTrendChart();
}

function renderOverviewTrendChart() {
  const ctx = document.getElementById("overviewTrendChart");
  if (state.charts.overviewTrend) state.charts.overviewTrend.destroy();

  const titleEl = document.getElementById("overviewChartTitle");
  const legendEl = document.getElementById("overviewChartLegend");
  const range = state.overviewRange;

  let labels = [];
  let datasets = [];
  let markerOpt = { index: null, label: "" };

  if (range === "split") {
    titleEl.textContent = "Pembagian Data Training & Testing (2020–2025)";
    const trainEnd = state.summary.split.train_end;
    const trainPart = state.daily.filter((r, idx) => r.date <= trainEnd && (idx % 3 === 0 || r.date === trainEnd));
    const testPart = state.daily.filter((r) => r.date > trainEnd);
    const sampled = [...trainPart, ...testPart];
    labels = sampled.map((r) => fmtDateShort(r.date));
    const splitIdx = sampled.findIndex((r) => r.date >= state.summary.split.test_start);
    markerOpt = { index: splitIdx, label: "Awal Testing" };

    datasets = [
      {
        label: "Batas Atas 90%",
        data: sampled.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).high90 : null)),
        borderColor: "transparent",
        pointRadius: 0,
        fill: false,
        tension: 0.15,
      },
      {
        label: "Interval 90%",
        data: sampled.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).low90 : null)),
        borderColor: "transparent",
        backgroundColor: "rgba(242, 153, 74, 0.30)",
        pointRadius: 0,
        fill: "-1",
        tension: 0.15,
      },
      {
        label: "Data Training (Jan 2020 – Okt 2024)",
        data: sampled.map((r) => (r.date <= trainEnd ? r.close : null)),
        borderColor: "#64748B",
        borderWidth: 1.9,
        pointRadius: 0,
        tension: 0.12,
      },
      {
        label: "Data Testing Aktual (Nov 2024 – Des 2025)",
        data: sampled.map((r) => (r.date >= trainEnd ? r.close : null)),
        borderColor: "#00897B",
        borderWidth: 2.1,
        pointRadius: 0,
        tension: 0.15,
      },
      {
        label: `Prediksi ${state.summary.selected_model.label}`,
        data: sampled.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).pred_close : null)),
        borderColor: "#E67E22",
        borderWidth: 1.8,
        borderDash: [4, 3],
        pointRadius: 0,
        tension: 0.15,
      },
    ];
    legendEl.innerHTML = `
      <span class="legend-item"><span class="legend-line solid-slate"></span> Training (2020–Okt 2024)</span>
      <span class="legend-item"><span class="legend-line solid-teal"></span> Testing Aktual</span>
      <span class="legend-item"><span class="legend-line dotted-orange"></span> Prediksi (${state.summary.selected_model.label})</span>
      <span class="legend-item"><span class="legend-box orange-band"></span> Interval 90%</span>
    `;
  } else if (range === "test") {
    titleEl.textContent = "Aktual vs Prediksi SARIMA & ARIMA (Nov 2024 – Des 2025)";
    labels = state.testRows.map((r) => fmtDateShort(r.date));
    datasets = [
      {
        label: "Batas Atas 90%",
        data: state.testRows.map((r) => r.high90),
        borderColor: "transparent",
        pointRadius: 0,
        fill: false,
        tension: 0.15,
      },
      {
        label: "Interval 90%",
        data: state.testRows.map((r) => r.low90),
        borderColor: "transparent",
        backgroundColor: "rgba(242, 153, 74, 0.24)",
        pointRadius: 0,
        fill: "-1",
        tension: 0.15,
      },
      {
        label: "Aktual (USD)",
        data: state.testRows.map((r) => r.actual_close),
        borderColor: "#00897B",
        borderWidth: 2.3,
        pointRadius: 0,
        tension: 0.15,
      },
      {
        label: state.summary.models.sarima.label,
        data: state.testRows.map((r) => r.sarima_pred),
        borderColor: "#E67E22",
        borderWidth: 1.9,
        borderDash: [4, 3],
        pointRadius: 0,
        tension: 0.15,
      },
      {
        label: state.summary.models.arima.label,
        data: state.testRows.map((r) => r.arima_pred),
        borderColor: "#0F172A",
        borderWidth: 1.5,
        borderDash: [2, 3],
        pointRadius: 0,
        tension: 0.15,
      },
    ];
    legendEl.innerHTML = `
      <span class="legend-item"><span class="legend-line solid-teal"></span> Aktual</span>
      <span class="legend-item"><span class="legend-line dotted-orange"></span> ${state.summary.models.sarima.label}</span>
      <span class="legend-item"><span class="legend-box orange-band"></span> Interval 90%</span>
      <span class="legend-item"><span class="legend-line dashed-navy"></span> ${state.summary.models.arima.label}</span>
    `;
  } else {
    titleEl.textContent = "Harga Historis, Prediksi Rolling & Proyeksi";
    const histDays = Number(range) || 90;
    const futDays = histDays <= 30 ? 30 : histDays <= 90 ? 45 : 120;
    const histSlice = state.daily.slice(-histDays);
    const futSlice = state.forecast.slice(0, futDays);

    labels = [...histSlice.map((r) => r.date), ...futSlice.map((r) => r.date)].map(fmtDateShort);
    markerOpt = { index: histSlice.length - 1, label: "Data terakhir" };

    // Gabungkan prediksi rolling 1-step (periode uji) dengan simulasi stokastik SARIMA (2026+)
    // beserta pita interval 90% yang mengikuti lekuk kurva prediksi. Garis tipis menampilkan mean ekspektasi.
    const actualData = [...histSlice.map((r) => r.close), ...futSlice.map(() => null)];
    const histPred = histSlice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).pred_close : null));
    const histLow = histSlice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).low90 : null));
    const histHigh = histSlice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).high90 : null));

    const futSim = futSlice.map((r) => (r.sim_close !== undefined ? r.sim_close : r.pred_close));
    const futSimLow = futSlice.map((r) => (r.sim_low90 !== undefined ? r.sim_low90 : r.low90));
    const futSimHigh = futSlice.map((r) => (r.sim_high90 !== undefined ? r.sim_high90 : r.high90));

    const padNulls = Array(Math.max(histSlice.length - 1, 0)).fill(null);
    const meanLineData = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.pred_close)];

    const predData = [...histPred, ...futSim];
    const lowData = [...histLow, ...futSimLow];
    const highData = [...histHigh, ...futSimHigh];

    datasets = [
      { label: "Batas Atas 90%", data: highData, borderColor: "transparent", pointRadius: 0, fill: false, tension: 0.12 },
      { label: "Interval 90%", data: lowData, borderColor: "transparent", backgroundColor: "rgba(242, 153, 74, 0.28)", pointRadius: 0, fill: "-1", tension: 0.12 },
      { label: "Aktual", data: actualData, borderColor: "#00897B", borderWidth: 2.3, pointRadius: 0, tension: 0.12 },
      { label: "Prediksi & Simulasi", data: predData, borderColor: "#E67E22", borderWidth: 2.3, borderDash: [4, 3], pointRadius: 0, tension: 0.12 },
      { label: "Rata-rata Ekspektasi", data: meanLineData, borderColor: "rgba(15, 23, 42, 0.50)", borderWidth: 1.4, borderDash: [6, 4], pointRadius: 0, tension: 0.12 },
    ];
    legendEl.innerHTML = `
      <span class="legend-item"><span class="legend-line solid-teal"></span> Aktual</span>
      <span class="legend-item"><span class="legend-line dotted-orange"></span> Rolling &amp; Simulasi (${state.summary.selected_model.label})</span>
      <span class="legend-item"><span class="legend-box orange-band"></span> Interval 90%</span>
      <span class="legend-item"><span class="legend-line dashed-navy"></span> Ekspektasi Mean</span>
    `;
  }

  state.charts.overviewTrend = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 24 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { display: false },
        verticalMarker: markerOpt,
        tooltip: {
          callbacks: {
            label: (c) => {
              if (c.dataset.label === "Batas Atas 90%") return null;
              if (c.dataset.label === "Interval 90%") {
                const lo = datasets[1].data[c.dataIndex];
                const hi = datasets[0].data[c.dataIndex];
                if (lo === null || hi === null) return null;
                return `Interval 90%: ${fmtUSD(lo)} – ${fmtUSD(hi)}`;
              }
              if (c.parsed.y === null) return null;
              return `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}`;
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 9, font: { size: 11 }, color: "#475569" } },
        y: {
          title: { display: true, text: "Harga (USD)", color: "#334155", font: { size: 12, weight: "600" } },
          grid: { color: "#E2E8F0" },
          ticks: { font: { size: 11 }, color: "#475569", callback: (val) => "$" + Number(val).toLocaleString("en-US") },
        },
      },
    },
    plugins: [verticalMarkerPlugin],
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
  const selLabel = state.summary.selected_model.label;

  // KASUS 1: Tanggal berada di periode testing (1 Nov 2024 – 31 Des 2025)
  if (testRow) {
    const v = getVerdict(testRow.ape_pct);
    titleEl.textContent = `Evaluasi Tanggal Uji: ${fmtDateLong(dateStr)}`;
    descEl.textContent = `Data Testing (Nov 2024 – Des 2025). Menampilkan perbandingan ${selLabel} & ${state.summary.models.arima.label} terhadap fakta aktual.`;
    badgeEl.className = `status-badge ${v.cls}`;
    badgeEl.textContent = `${v.label} (APE ${testRow.ape_pct.toFixed(2)}%)`;

    gridEl.innerHTML = `
      <div class="res-box primary">
        <span>Prediksi ${selLabel}</span>
        <strong>${fmtUSD(testRow.pred_close, 2)}</strong>
        <small>Return Prediksi: ${fmtPct(testRow.pred_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Harga Aktual (Fakta)</span>
        <strong>${fmtUSD(testRow.actual_close, 2)}</strong>
        <small>Return Aktual: ${fmtPct(testRow.actual_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Pembanding ${state.summary.models.arima.label}</span>
        <strong>${fmtUSD(testRow.arima_pred, 2)}</strong>
        <small>Selisih Best: ${fmtSignedUSD(testRow.diff_usd)}</small>
      </div>
      <div class="res-box">
        <span>Arah Harian &amp; Interval 90%</span>
        <strong>${testRow.dir_match ? "Arah Tepat" : "Arah Berlawanan"}</strong>
        <small>${fmtUSD(testRow.low90)} – ${fmtUSD(testRow.high90)}</small>
      </div>
    `;
    renderInteractiveChartPast(dateStr);
    return;
  }

  // KASUS 2: Tanggal berada di periode training (1 Jan 2020 – 31 Okt 2024)
  if (dailyRow) {
    const prevIdx = dailyRow._idx - 1;
    const prevClose = prevIdx >= 0 ? state.daily[prevIdx].close : dailyRow.open;
    const retPct = ((dailyRow.close - prevClose) / prevClose) * 100;

    titleEl.textContent = `Catatan Data Training: ${fmtDateLong(dateStr)}`;
    descEl.textContent = "Tanggal ini digunakan sebagai data latih (1 Jan 2020 – 31 Okt 2024) untuk identifikasi parameter dan pelatihan model.";
    badgeEl.className = "status-badge neutral";
    badgeEl.textContent = "Data Training";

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
        <strong>Periode Training</strong>
        <small>Pilih ≥ 2024-11-01 untuk uji prediksi</small>
      </div>
    `;
    renderInteractiveChartPast(dateStr);
    return;
  }

  // KASUS 3: Tanggal masa mendatang (2026-01-01 s/d 2030-12-31)
  if (fcRow) {
    const diffFromLast = fcRow.pred_close - state.lastActualClose;
    const pctFromLast = (diffFromLast / state.lastActualClose) * 100;
    const prev30Idx = Math.max(0, state.daily.length - 31);
    const prev30Close = state.daily[prev30Idx].close;
    const trend30Pct = ((state.lastActualClose - prev30Close) / prev30Close) * 100;
    const daysAhead = Math.round(
      (new Date(dateStr + "T00:00:00Z") - new Date(state.lastActualDate + "T00:00:00Z")) / 86400000
    );

    titleEl.textContent = `Proyeksi Masa Depan: ${fmtDateLong(dateStr)}`;
    descEl.textContent = `Proyeksi +${daysAhead} hari setelah penutupan terakhir (${state.lastActualDate}) menggunakan ${selLabel}.`;
    badgeEl.className = "status-badge warn";
    badgeEl.textContent = `Proyeksi +${daysAhead} Hari`;

    gridEl.innerHTML = `
      <div class="res-box future">
        <span>Proyeksi ${selLabel}</span>
        <strong>${fmtUSD(fcRow.pred_close, 2)}</strong>
        <small>Perubahan harian: ${fmtPct(fcRow.pred_ret_pct, true)}</small>
      </div>
      <div class="res-box">
        <span>Dibandingkan Close ${state.lastActualDate}</span>
        <strong>${fmtSignedUSD(diffFromLast)}</strong>
        <small>Kumulatif: ${fmtPct(pctFromLast, true)}</small>
      </div>
      <div class="res-box">
        <span>Rentang Prediksi (90%)</span>
        <strong>${fmtUSD(fcRow.low90)} – ${fmtUSD(fcRow.high90)}</strong>
        <small>Pembanding ARIMA: ${fmtUSD(fcRow.arima_pred, 2)}</small>
      </div>
      <div class="res-box">
        <span>Tren 30 Hari Terakhir</span>
        <strong>${fmtPct(trend30Pct, true)}</strong>
        <small>${fmtUSD(prev30Close)} → ${fmtUSD(state.lastActualClose)}</small>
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
  const start = Math.max(0, idx - 30);
  const end = Math.min(state.daily.length, idx + 31);
  const slice = state.daily.slice(start, end);

  const labels = slice.map((r) => r.date);
  const pointRadii = slice.map((r) => (r.date === centerDate ? 6 : 0));

  const datasets = [
    {
      label: "Harga Aktual (USD)",
      data: slice.map((r) => r.close),
      borderColor: "#00897B",
      borderWidth: 2.3,
      pointRadius: pointRadii,
      pointBackgroundColor: "#E67E22",
      tension: 0.15,
    },
  ];
  const sarimaPts = slice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).sarima_pred : null));
  const arimaPts = slice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).arima_pred : null));
  const lowPts = slice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).low90 : null));
  const highPts = slice.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).high90 : null));
  if (sarimaPts.some((v) => v !== null)) {
    datasets.unshift(
      {
        label: "Batas Atas 90%",
        data: highPts,
        borderColor: "transparent",
        pointRadius: 0,
        fill: false,
        tension: 0.15,
      },
      {
        label: "Interval 90%",
        data: lowPts,
        borderColor: "transparent",
        backgroundColor: "rgba(242, 153, 74, 0.22)",
        pointRadius: 0,
        fill: "-1",
        tension: 0.15,
      }
    );
    datasets.push({
      label: state.summary.models.sarima.label,
      data: sarimaPts,
      borderColor: "#E67E22",
      borderWidth: 1.9,
      borderDash: [4, 3],
      pointRadius: pointRadii,
      tension: 0.15,
    });
    datasets.push({
      label: state.summary.models.arima.label,
      data: arimaPts,
      borderColor: "#0F172A",
      borderWidth: 1.6,
      borderDash: [2, 3],
      pointRadius: 0,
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
        legend: { position: "top", labels: { filter: (item) => item.text !== "Batas Atas 90%" } },
        tooltip: {
          callbacks: {
            label: (c) => {
              if (c.dataset.label === "Batas Atas 90%") return null;
              if (c.dataset.label === "Interval 90%") {
                const lo = lowPts[c.dataIndex];
                const hi = highPts[c.dataIndex];
                if (lo === null || hi === null) return null;
                return `Interval 90%: ${fmtUSD(lo)} – ${fmtUSD(hi)}`;
              }
              if (c.parsed.y === null) return null;
              return `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}`;
            },
          },
        },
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
  const targetIdx = state.forecast.findIndex((r) => r.date === targetDate);
  const count = Math.max(horizonDays, targetIdx >= 0 ? targetIdx + 1 : horizonDays);
  const futSlice = state.forecast.slice(0, count);

  const labels = [...histTail.map((r) => r.date), ...futSlice.map((r) => r.date)];
  const splitIndex = histTail.length - 1;
  const histSeries = [...histTail.map((r) => r.close), ...futSlice.map(() => null)];
  const padNulls = Array(Math.max(histTail.length - 1, 0)).fill(null);

  const simSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => (r.sim_close !== undefined ? r.sim_close : r.pred_close))];
  const simLowSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => (r.sim_low90 !== undefined ? r.sim_low90 : r.low90))];
  const simHighSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => (r.sim_high90 !== undefined ? r.sim_high90 : r.high90))];
  const meanSeries = [...padNulls, state.lastActualClose, ...futSlice.map((r) => r.pred_close)];

  state.charts.interactive = new Chart(ctx, {
    type: "line",
    data: {
      labels,
      datasets: [
        { label: "Historis 60 Hari Terakhir", data: histSeries, borderColor: "#00897B", borderWidth: 2.2, pointRadius: 0, tension: 0.15 },
        { label: "Batas Atas Interval 90%", data: simHighSeries, borderColor: "transparent", pointRadius: 0, fill: false, tension: 0.15 },
        { label: "Batas Bawah Interval 90%", data: simLowSeries, borderColor: "transparent", backgroundColor: "rgba(242, 153, 74, 0.22)", pointRadius: 0, fill: "-1", tension: 0.15 },
        {
          label: `Simulasi Stokastik ${state.summary.selected_model.label}`,
          data: simSeries,
          borderColor: "#E67E22",
          borderWidth: 2.3,
          borderDash: [4, 4],
          pointRadius: labels.map((d) => (d === targetDate ? 6 : 0)),
          pointBackgroundColor: "#E11D48",
          tension: 0.15,
        },
        {
          label: `Rata-rata Ekspektasi (${state.summary.selected_model.label})`,
          data: meanSeries,
          borderColor: "rgba(15, 23, 42, 0.65)",
          borderWidth: 1.6,
          borderDash: [6, 4],
          pointRadius: labels.map((d) => (d === targetDate ? 5 : 0)),
          pointBackgroundColor: "#0F172A",
          tension: 0.15,
        },
      ],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 24 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", labels: { filter: (item) => !item.text.includes("Batas") } },
        verticalMarker: { index: splitIndex, label: "Data terakhir" },
        tooltip: {
          callbacks: {
            label: (c) => {
              if (c.dataset.label === "Batas Atas Interval 90%") return null;
              if (c.dataset.label === "Batas Bawah Interval 90%") {
                const lo = simLowSeries[c.dataIndex];
                const hi = simHighSeries[c.dataIndex];
                if (lo === null || hi === null) return null;
                return `Interval Simulasi 90%: ${fmtUSD(lo)} – ${fmtUSD(hi)}`;
              }
              return c.parsed.y === null ? null : `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}`;
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
        y: { grid: { color: "#E2E8F0" }, ticks: { callback: (v) => "$" + Number(v).toLocaleString("en-US") } },
      },
    },
    plugins: [verticalMarkerPlugin],
  });
}

function renderMilestoneTable() {
  const steps = [
    { label: "1 Hari (t+1)", idx: 0 },
    { label: "7 Hari (1 Minggu)", idx: 6 },
    { label: "30 Hari (1 Bulan)", idx: 29 },
    { label: "90 Hari (3 Bulan)", idx: 89 },
    { label: "1 Tahun", idx: 364 },
    { label: "3 Tahun", idx: 1094 },
    { label: "5 Tahun", idx: state.forecast.length - 1 },
  ];

  document.getElementById("milestoneDesc").textContent =
    `Perbandingan ${state.summary.selected_model.label} (terbaik), ${state.summary.models.arima.label}, dan interval prediksi 90%.`;

  document.getElementById("milestoneTableBody").innerHTML = steps
    .filter((s) => state.forecast[s.idx])
    .map((s) => {
      const r = state.forecast[s.idx];
      const chgPct = ((r.pred_close - state.lastActualClose) / state.lastActualClose) * 100;
      return `
        <tr>
          <td><strong>${s.label}</strong></td>
          <td><a class="date-jump" onclick="jumpToForecastDate('${r.date}')">${r.date}</a></td>
          <td><strong>${fmtUSD(r.pred_close, 2)}</strong></td>
          <td>${fmtUSD(r.arima_pred, 2)}</td>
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
  renderModelInfoList();
  renderEvalComparisonTable();
  renderEvalSplitChart();
  renderAdfAndSeasonality();
  renderAcfPacfChart();
  renderCandidateTable();
  renderEvalClassificationAndResid();
  renderEvalErrorChart();
  renderEvalDetailTable();
}

function renderModelInfoList() {
  const s = state.summary;
  const dq = s.dataset;
  const sp = s.split;
  const sel = s.selected_model;
  const bestParams = Object.entries(s.models[sel.key].params)
    .map(([k, v]) => `${k}=${v}`)
    .join(", ");

  document.getElementById("modelInfoList").innerHTML = `
    <div class="kv-row"><span>Sumber Data</span><strong>${dq.source}</strong></div>
    <div class="kv-row"><span>Rentang Dataset</span><strong>${dq.start_date} s/d ${dq.end_date} (${dq.total_rows.toLocaleString("id-ID")} hari)</strong></div>
    <div class="kv-row"><span>Kualitas Data</span><strong>Duplikat: ${dq.duplicate_dates_removed} • Missing awal: ${dq.missing_values_total_before} • Sisa: ${dq.missing_values_after}</strong></div>
    <div class="kv-row"><span>Periode Training</span><strong>${sp.train_start} s/d ${sp.train_end} (${sp.train_days} hari / ${sp.train_pct}%)</strong></div>
    <div class="kv-row"><span>Periode Testing</span><strong>${sp.test_start} s/d ${sp.test_end} (${sp.test_days} hari / ${sp.test_pct}%)</strong></div>
    <div class="kv-row"><span>Model Terbaik</span><strong>${sel.label}</strong></div>
    <div class="kv-row"><span>Parameter Terestimasi</span><strong>${bestParams}</strong></div>
    <div class="kv-row"><span>Orde Differencing</span><strong>d=${s.stationarity.chosen_d} (ADF raw p=${s.stationarity.tests[0].p_value_display} → diff p=${s.stationarity.tests[s.stationarity.tests.length - 1].p_value_display})</strong></div>
  `;
}

function renderEvalComparisonTable() {
  const s = state.summary;
  const metricKey = state.evalScheme === "rolling" ? "metrics_rolling" : "metrics_static";
  const rows = [
    { key: "sarima", label: s.models.sarima.label, m: s.models.sarima[metricKey], d: s.models.sarima.diagnostics },
    { key: "arima", label: s.models.arima.label, m: s.models.arima[metricKey], d: s.models.arima.diagnostics },
    { key: "naive", label: s.models.naive.label, m: s.models.naive[metricKey], d: null },
  ];

  document.getElementById("evalRegTableBody").innerHTML = rows
    .map((r) => {
      const isWinner = r.key === s.selected_model.key;
      return `
        <tr class="${isWinner ? "row-best" : ""}">
          <td><strong>${r.label}</strong> ${isWinner ? '<span class="status-badge ok" style="margin-left:4px;">Terbaik</span>' : ""}</td>
          <td>${fmtUSD(r.m.mae, 2)}</td>
          <td>${fmtUSD(r.m.rmse, 2)}</td>
          <td><strong>${fmtPct(r.m.mape)}</strong></td>
          <td>${r.m.r2.toFixed(4)}</td>
          <td>${r.d ? r.d.aic.toFixed(2) : "—"}</td>
          <td>${r.d ? r.d.bic.toFixed(2) : "—"}</td>
        </tr>
      `;
    })
    .join("");

  document.getElementById("evalSelectionRationale").innerHTML =
    `<strong>Kriteria Pemilihan:</strong> ${s.selected_model.selection_criterion}.` +
    (s.selected_model.seasonal_note ? ` ${s.selected_model.seasonal_note}` : "");
}

function renderEvalSplitChart() {
  const ctx = document.getElementById("evalSplitChart");
  if (state.charts.evalSplit) state.charts.evalSplit.destroy();

  const view = state.splitView;
  let labels = [];
  let datasets = [];
  let markerOpt = { index: null, label: "" };

  if (view === "full") {
    const trainEnd = state.summary.split.train_end;
    const trainPart = state.daily.filter((r, idx) => r.date <= trainEnd && (idx % 3 === 0 || r.date === trainEnd));
    const testPart = state.daily.filter((r) => r.date > trainEnd);
    const sampled = [...trainPart, ...testPart];
    labels = sampled.map((r) => fmtDateShort(r.date));
    const splitIdx = sampled.findIndex((r) => r.date >= state.summary.split.test_start);
    markerOpt = { index: splitIdx, label: "Batas Split" };
    datasets = [
      { label: "Batas Atas 90%", data: sampled.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).high90 : null)), borderColor: "transparent", pointRadius: 0, fill: false, tension: 0.15 },
      { label: "Interval 90%", data: sampled.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).low90 : null)), borderColor: "transparent", backgroundColor: "rgba(242, 153, 74, 0.30)", pointRadius: 0, fill: "-1", tension: 0.15 },
      { label: "Training (Jan 2020 – Okt 2024)", data: sampled.map((r) => (r.date <= trainEnd ? r.close : null)), borderColor: "#64748B", borderWidth: 1.9, pointRadius: 0 },
      { label: "Testing Aktual (Nov 2024 – Des 2025)", data: sampled.map((r) => (r.date >= trainEnd ? r.close : null)), borderColor: "#00897B", borderWidth: 2.1, pointRadius: 0 },
      { label: `${state.summary.models.sarima.label} (Rolling)`, data: sampled.map((r) => (state.testMap.has(r.date) ? state.testMap.get(r.date).sarima_pred : null)), borderColor: "#E67E22", borderWidth: 1.8, borderDash: [4, 3], pointRadius: 0 },
    ];
  } else {
    const isStatic = view === "test_static";
    labels = state.testRows.map((r) => fmtDateShort(r.date));
    datasets = [];
    if (!isStatic) {
      datasets.push(
        { label: "Batas Atas 90%", data: state.testRows.map((r) => r.high90), borderColor: "transparent", pointRadius: 0, fill: false, tension: 0.15 },
        { label: "Interval 90%", data: state.testRows.map((r) => r.low90), borderColor: "transparent", backgroundColor: "rgba(242, 153, 74, 0.24)", pointRadius: 0, fill: "-1", tension: 0.15 }
      );
    }
    datasets.push(
      { label: "Aktual (Nov 2024 – Des 2025)", data: state.testRows.map((r) => r.actual_close), borderColor: "#00897B", borderWidth: 2.3, pointRadius: 0, tension: 0.15 },
      { label: state.summary.models.sarima.label, data: state.testRows.map((r) => (isStatic ? r.sarima_static : r.sarima_pred)), borderColor: "#E67E22", borderWidth: 2, borderDash: [5, 3], pointRadius: 0, tension: 0.15 },
      { label: state.summary.models.arima.label, data: state.testRows.map((r) => (isStatic ? r.arima_static : r.arima_pred)), borderColor: "#0F172A", borderWidth: 1.7, borderDash: [2, 3], pointRadius: 0, tension: 0.15 }
    );
  }

  state.charts.evalSplit = new Chart(ctx, {
    type: "line",
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { top: 24 } },
      interaction: { mode: "index", intersect: false },
      plugins: {
        legend: { position: "top", labels: { filter: (item) => item.text !== "Batas Atas 90%" } },
        verticalMarker: markerOpt,
        tooltip: {
          callbacks: {
            label: (c) => {
              if (c.dataset.label === "Batas Atas 90%") return null;
              if (c.dataset.label === "Interval 90%") {
                const lo = datasets[1].data[c.dataIndex];
                const hi = datasets[0].data[c.dataIndex];
                if (lo === null || hi === null) return null;
                return `Interval 90%: ${fmtUSD(lo)} – ${fmtUSD(hi)}`;
              }
              if (c.parsed.y === null) return null;
              return `${c.dataset.label}: ${fmtUSD(c.parsed.y, 2)}`;
            },
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { maxTicksLimit: 10 } },
        y: { grid: { color: "#E2E8F0" }, ticks: { callback: (v) => "$" + Number(v).toLocaleString("en-US") } },
      },
    },
    plugins: [verticalMarkerPlugin],
  });
}

function renderAdfAndSeasonality() {
  const s = state.summary;
  document.getElementById("adfTableBody").innerHTML = s.stationarity.tests
    .map((t) => `
      <tr>
        <td><strong>${t.label}</strong></td>
        <td>${t.statistic.toFixed(4)}</td>
        <td>${t.p_value_display}</td>
        <td>${t.critical_values["5%"].toFixed(4)}</td>
        <td><span class="status-badge ${t.is_stationary ? "ok" : "warn"}">${t.is_stationary ? "Stasioner" : "Tidak Stasioner"}</span></td>
      </tr>
    `)
    .join("");

  document.getElementById("seasonalSummaryBox").innerHTML =
    `<strong>Analisis Musiman (s=${s.seasonality.period}):</strong> ${s.seasonality.summary}`;
}

function renderAcfPacfChart() {
  const ctx = document.getElementById("acfPacfChart");
  if (state.charts.acfPacf) state.charts.acfPacf.destroy();

  const ap = state.summary.acf_pacf;
  const isAcf = state.acfSeries === "acf";
  const vals = isAcf ? ap.acf : ap.pacf;
  const sigSet = new Set(isAcf ? ap.significant_acf_lags : ap.significant_pacf_lags);

  document.getElementById("acfPacfMeta").textContent =
    `Batas signifikansi 95%: ±${ap.conf_bound.toFixed(4)} • Lag signifikan: [${(isAcf ? ap.significant_acf_lags : ap.significant_pacf_lags).join(", ")}]`;

  state.charts.acfPacf = new Chart(ctx, {
    type: "bar",
    data: {
      labels: ap.lags.map((l) => `L${l}`),
      datasets: [
        {
          label: isAcf ? "ACF" : "PACF",
          data: vals,
          backgroundColor: ap.lags.map((l) => (sigSet.has(l) ? "#E67E22" : "#00897B")),
          borderRadius: 3,
        },
        {
          type: "line",
          label: "+95% CI",
          data: ap.lags.map(() => ap.conf_bound),
          borderColor: "#64748B",
          borderWidth: 1.2,
          borderDash: [4, 4],
          pointRadius: 0,
        },
        {
          type: "line",
          label: "-95% CI",
          data: ap.lags.map(() => -ap.conf_bound),
          borderColor: "#64748B",
          borderWidth: 1.2,
          borderDash: [4, 4],
          pointRadius: 0,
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
            label: (c) => `${c.dataset.label}: ${Number(c.parsed.y).toFixed(4)}`,
          },
        },
      },
      scales: {
        x: { grid: { display: false }, ticks: { font: { size: 10 } } },
        y: { grid: { color: "#E2E8F0" }, suggestedMin: -0.1, suggestedMax: 0.1 },
      },
    },
  });
}

function renderCandidateTable() {
  const s = state.summary;
  const list = state.candFamily === "arima" ? s.candidate_models.arima_grid : s.candidate_models.sarima_grid;
  const bestLabel = state.candFamily === "arima" ? s.models.arima.label : s.models.sarima.label;

  document.getElementById("candidateTableBody").innerHTML = list
    .map((c) => `
      <tr class="${c.label === bestLabel ? "row-best" : ""}">
        <td><strong>${c.label}</strong></td>
        <td>${c.aic.toFixed(2)}</td>
        <td>${c.bic.toFixed(2)}</td>
        <td>${c.llf.toFixed(2)}</td>
        <td><span class="status-badge ${c.converged ? "ok" : "warn"}">${c.label === bestLabel ? "Terpilih" : (c.converged ? "Konvergen" : "Cek")}</span></td>
      </tr>
    `)
    .join("");
}

function renderEvalClassificationAndResid() {
  const s = state.summary;
  const dirKey = state.evalScheme === "rolling" ? "direction_rolling" : "direction_static";
  const bestKey = s.selected_model.key;
  const bestModel = s.models[bestKey];
  const dBest = bestModel[dirKey];
  const dArima = s.models.arima[dirKey];
  const dSarima = s.models.sarima[dirKey];

  document.getElementById("evalClsTableBody").innerHTML = `
    <tr class="${bestKey === "sarima" ? "row-best" : ""}">
      <td><strong>${s.models.sarima.label}</strong></td>
      <td>${dSarima.accuracy.toFixed(2)}%</td>
      <td>${dSarima.precision_weighted.toFixed(2)}%</td>
      <td>${dSarima.recall_weighted.toFixed(2)}%</td>
      <td><strong>${dSarima.f1_weighted.toFixed(2)}%</strong></td>
    </tr>
    <tr class="${bestKey === "arima" ? "row-best" : ""}">
      <td><strong>${s.models.arima.label}</strong></td>
      <td>${dArima.accuracy.toFixed(2)}%</td>
      <td>${dArima.precision_weighted.toFixed(2)}%</td>
      <td>${dArima.recall_weighted.toFixed(2)}%</td>
      <td><strong>${dArima.f1_weighted.toFixed(2)}%</strong></td>
    </tr>
  `;

  const cm = dBest.confusion_matrix;
  document.getElementById("confusionMatrixGrid").innerHTML = `
    <div class="cm-cell ok"><span>True Negative (${bestModel.label})</span><strong>${cm.tn} hari</strong></div>
    <div class="cm-cell bad"><span>False Positive</span><strong>${cm.fp} hari</strong></div>
    <div class="cm-cell warn"><span>False Negative</span><strong>${cm.fn} hari</strong></div>
    <div class="cm-cell ok"><span>True Positive</span><strong>${cm.tp} hari</strong></div>
  `;

  const dg = bestModel.diagnostics;
  document.getElementById("residualDiagBox").innerHTML =
    `<strong>Uji Residual Ljung-Box (${bestModel.label}):</strong> ` +
    `p-value lag 14 = <strong>${dg.ljung_box_p14}</strong>, lag 21 = <strong>${dg.ljung_box_p21}</strong> ` +
    `(${dg.is_white_noise_p14 ? "residual bersifat white noise / tidak ada autokorelasi tersisa" : "masih terdapat pola autokorelasi pada residual"}).`;
}

function renderEvalErrorChart() {
  const ctx = document.getElementById("evalErrorBarChart");
  if (state.charts.evalError) state.charts.evalError.destroy();

  const labels = state.testRows.map((r) => r.date);
  const errs = state.testRows.map((r) => ((r.pred_close - r.actual_close) / r.actual_close) * 100);
  const colors = state.testRows.map((r) =>
    r.ape_pct <= 1.5 ? "#00897B" : r.ape_pct <= 3.0 ? "#F59E0B" : "#E11D48"
  );

  state.charts.evalError = new Chart(ctx, {
    type: "bar",
    data: {
      labels,
      datasets: [{ label: "Selisih Prediksi (%)", data: errs, backgroundColor: colors, borderRadius: 2 }],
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
  let rows = [...state.testRows].reverse();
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
          <td>${fmtUSD(r.actual_close, 2)}</td>
          <td>${fmtUSD(r.sarima_pred, 2)}</td>
          <td>${fmtUSD(r.arima_pred, 2)}</td>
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
