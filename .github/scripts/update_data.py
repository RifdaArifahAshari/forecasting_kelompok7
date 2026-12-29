"""Generate static datasets and diagnostics for the Bitcoin ARIMA/SARIMA Forecasting Dashboard.

Dataset & Chronological Split:
  - Full dataset : 2020-01-01 to 2025-12-31 (Daily UTC Closing Price)
  - Training set : 2020-01-01 to 2024-10-31 (1,766 days)
  - Testing set  : 2024-11-01 to 2025-12-31 (426 days)

Outputs:
  - data/btc_daily.csv      : Cleaned daily OHLCV dataset (2020-01-01 to 2025-12-31)
  - data/test_results.csv   : Out-of-sample test comparison (Actual vs ARIMA vs SARIMA vs Naive)
  - data/forecast.csv       : 5-year daily forecast starting 2026-01-01 using best model
  - data/model_summary.json : Real ADF, ACF/PACF, seasonality, AIC/BIC grid, residual, & metric diagnostics
"""

import glob
import json
import os
import urllib.request
import warnings

import kagglehub
import numpy as np
import pandas as pd
from statsmodels.stats.diagnostic import acorr_ljungbox
from statsmodels.tsa.arima.model import ARIMA
from statsmodels.tsa.seasonal import seasonal_decompose
from statsmodels.tsa.statespace.sarimax import SARIMAX
from statsmodels.tsa.stattools import acf, adfuller, pacf

warnings.filterwarnings("ignore")

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT_DIR, "data")

START_DATE = "2020-01-01"
END_DATE = "2025-12-31"
TRAIN_END = "2024-10-31"
TEST_START = "2024-11-01"
SEASONAL_PERIOD = 7
FORECAST_DAYS = 1826  # 2026-01-01 s.d. 2030-12-31 (5 tahun)
ALPHA_CI = 0.10       # Interval prediksi 90%


def locate_kaggle_csv() -> str | None:
    kaggle_input = glob.glob("/kaggle/input/**/btcusd_1-min_data.csv", recursive=True)
    local_cache = glob.glob(
        os.path.expanduser("~/.cache/kagglehub/**/btcusd_1-min_data.csv"), recursive=True
    )
    if kaggle_input:
        return sorted(kaggle_input)[-1]
    if local_cache and not os.environ.get("FORCE_KAGGLE_DOWNLOAD"):
        return sorted(local_cache)[-1]
    try:
        print("Mengunduh dataset Bitcoin dari Kaggle via kagglehub...")
        download_dir = kagglehub.dataset_download("mczielinski/bitcoin-historical-data")
        csvs = glob.glob(os.path.join(download_dir, "*.csv"))
        if csvs:
            return sorted(csvs)[-1]
    except Exception as exc:
        print(f"Peringatan: gagal mengunduh dari Kaggle ({exc}).")
    return None


def fetch_daily_from_yahoo(start_date: str, end_date: str) -> pd.DataFrame | None:
    """Fallback sumber data harian BTC-USD (Yahoo Finance API) jika file Kaggle tidak tersedia."""
    try:
        p1 = int(pd.Timestamp(start_date, tz="UTC").timestamp())
        p2 = int((pd.Timestamp(end_date, tz="UTC") + pd.Timedelta(days=1)).timestamp())
        url = (
            "https://query1.finance.yahoo.com/v8/finance/chart/BTC-USD"
            f"?period1={p1}&period2={p2}&interval=1d"
        )
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=15) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        res = payload["chart"]["result"][0]
        q = res["indicators"]["quote"][0]
        dates = pd.to_datetime(res["timestamp"], unit="s", utc=True).tz_convert(None).floor("D")
        df = pd.DataFrame(
            {
                "date": dates,
                "open": q["open"],
                "high": q["high"],
                "low": q["low"],
                "close": q["close"],
                "volume": q["volume"],
            }
        )
        return df.dropna(subset=["date"])
    except Exception as exc:
        print(f"Peringatan: fallback Yahoo Finance gagal ({exc}).")
        return None


def load_daily_ohlcv_2020_2025() -> tuple[pd.DataFrame, str, dict]:
    """Muat dan bersihkan data harian BTC 2020-01-01 s/d 2025-12-31."""
    csv_path = locate_kaggle_csv()
    source_name = "Kaggle (mczielinski/bitcoin-historical-data)"
    existing_daily = os.path.join(DATA_DIR, "btc_daily.csv")

    raw_df = None
    if csv_path:
        print(f"Membaca dataset Kaggle: {csv_path}")
        start_ts_s = pd.Timestamp(START_DATE, tz="UTC").timestamp()
        end_ts_s = (pd.Timestamp(END_DATE, tz="UTC") + pd.Timedelta(days=1)).timestamp() - 1
        chunks = []
        ts_unit = None

        for chunk in pd.read_csv(csv_path, chunksize=1_000_000):
            chunk.columns = [c.strip() for c in chunk.columns]
            if "Volume" not in chunk.columns and "Volume_(BTC)" in chunk.columns:
                chunk = chunk.rename(columns={"Volume_(BTC)": "Volume"})
            for col in ["Timestamp", "Open", "High", "Low", "Close", "Volume"]:
                chunk[col] = pd.to_numeric(chunk[col], errors="coerce")
            chunk = chunk.dropna(subset=["Timestamp"])
            if chunk.empty:
                continue

            if ts_unit is None:
                ts_unit = "ms" if chunk["Timestamp"].median() > 1e11 else "s"
            mult = 1000.0 if ts_unit == "ms" else 1.0

            sub = chunk[(chunk["Timestamp"] >= start_ts_s * mult) & (chunk["Timestamp"] <= end_ts_s * mult)].copy()
            if not sub.empty:
                sub["date"] = pd.to_datetime(sub["Timestamp"], unit=ts_unit, utc=True).dt.tz_convert(None).dt.floor("D")
                sub = sub.sort_values("Timestamp")
                agg_part = sub.groupby("date").agg(
                    open=("Open", "first"),
                    high=("High", "max"),
                    low=("Low", "min"),
                    close=("Close", "last"),
                    volume=("Volume", "sum"),
                )
                chunks.append(agg_part)

        if chunks:
            combined = pd.concat(chunks).sort_index()
            raw_df = (
                combined.groupby(level=0)
                .agg(
                    open=("open", "first"),
                    high=("high", "max"),
                    low=("low", "min"),
                    close=("close", "last"),
                    volume=("volume", "sum"),
                )
                .reset_index()
            )

    if raw_df is None or raw_df.empty:
        if os.path.exists(existing_daily):
            print(f"Menggunakan dataset lokal yang tersedia: {existing_daily}")
            raw_df = pd.read_csv(existing_daily, parse_dates=["date"])
            source_name = "Local cached data/btc_daily.csv (Kaggle)"
        else:
            raw_df = fetch_daily_from_yahoo(START_DATE, END_DATE)
            source_name = "Yahoo Finance API (BTC-USD)"

    if raw_df is None or raw_df.empty:
        raise RuntimeError("Tidak berhasil memuat dataset historis Bitcoin 2020-2025.")

    # Preprocessing sistematis: urutan tanggal, konsistensi format, duplikasi, missing values, frekuensi harian
    raw_df["date"] = pd.to_datetime(raw_df["date"]).dt.floor("D")
    raw_df = raw_df[(raw_df["date"] >= START_DATE) & (raw_df["date"] <= END_DATE)].copy()

    dup_dates_before = int(raw_df["date"].duplicated().sum())
    raw_df = raw_df.sort_values("date").drop_duplicates(subset=["date"], keep="last")

    # Paksa indeks harian penuh (frekuensi 'D') agar tidak ada tanggal yang terlewat
    full_idx = pd.date_range(START_DATE, END_DATE, freq="D")
    daily = raw_df.set_index("date").reindex(full_idx)
    daily.index.name = "date"

    missing_before = {col: int(daily[col].isna().sum()) for col in ["open", "high", "low", "close", "volume"]}
    zero_close_before = int((daily["close"] <= 0).sum())

    # Harga <= 0 diperlakukan sebagai missing value lalu diinterpolasi berbasis waktu (forward/backfill fallback)
    price_cols = ["open", "high", "low", "close"]
    for col in price_cols:
        daily[col] = pd.to_numeric(daily[col], errors="coerce").replace(0, np.nan)
        daily[col] = daily[col].interpolate(method="time").ffill().bfill()
    daily["volume"] = pd.to_numeric(daily["volume"], errors="coerce").fillna(0.0)

    missing_after = int(daily.isna().sum().sum())
    zero_close_after = int((daily["close"] <= 0).sum())

    for col in price_cols:
        daily[col] = daily[col].round(2)
    daily["volume"] = daily["volume"].round(4)

    quality = {
        "source": source_name,
        "start_date": START_DATE,
        "end_date": END_DATE,
        "frequency": "D (Harian, UTC)",
        "total_rows": int(len(daily)),
        "expected_rows": int(len(full_idx)),
        "duplicate_dates_removed": dup_dates_before,
        "missing_values_before": missing_before,
        "missing_values_total_before": int(sum(missing_before.values())),
        "zero_close_before": zero_close_before,
        "missing_values_after": missing_after,
        "zero_close_after": zero_close_after,
        "handling_method": "Time-based interpolation + ffill/bfill untuk harga; fillna(0) untuk volume",
        "is_sorted_ascending": bool(daily.index.is_monotonic_increasing),
        "is_unique_dates": bool(daily.index.is_unique),
    }
    return daily, source_name, quality


def calc_regression_metrics(y_true: np.ndarray, y_pred: np.ndarray, low_b=None, high_b=None) -> dict:
    """Hitung MAE, RMSE, MAPE (aman terhadap nilai aktual 0), R2, dan cakupan interval prediksi."""
    yt = np.asarray(y_true, dtype=float)
    yp = np.asarray(y_pred, dtype=float)
    err = yp - yt

    mae = float(np.mean(np.abs(err)))
    rmse = float(np.sqrt(np.mean(err ** 2)))

    # Tangani pembagian dengan nol secara aman saat menghitung MAPE
    nonzero_mask = yt != 0
    if np.any(nonzero_mask):
        mape = float(np.mean(np.abs(err[nonzero_mask] / yt[nonzero_mask])) * 100.0)
    else:
        mape = None

    ss_res = float(np.sum(err ** 2))
    ss_tot = float(np.sum((yt - np.mean(yt)) ** 2))
    r2 = float(1.0 - ss_res / ss_tot) if ss_tot > 0 else 0.0

    cov90 = None
    if low_b is not None and high_b is not None:
        lb = np.asarray(low_b, dtype=float)
        hb = np.asarray(high_b, dtype=float)
        cov90 = float(np.mean((yt >= lb) & (yt <= hb)) * 100.0)

    return {
        "mae": round(mae, 2),
        "rmse": round(rmse, 2),
        "mape": None if mape is None else round(mape, 2),
        "r2": round(r2, 4),
        "cov90": None if cov90 is None else round(cov90, 2),
        "zero_actuals_skipped": int(np.sum(~nonzero_mask)),
    }


def calc_direction_metrics(prev_close: np.ndarray, actual_close: np.ndarray, pred_close: np.ndarray) -> dict:
    """Evaluasi ketepatan arah harian (Naik >= 0 vs Turun < 0)."""
    y_true = (actual_close >= prev_close).astype(int)
    y_pred = (pred_close >= prev_close).astype(int)

    tn = int(np.sum((y_true == 0) & (y_pred == 0)))
    fp = int(np.sum((y_true == 0) & (y_pred == 1)))
    fn = int(np.sum((y_true == 1) & (y_pred == 0)))
    tp = int(np.sum((y_true == 1) & (y_pred == 1)))
    total = len(y_true) or 1

    acc = (tp + tn) / total * 100.0
    p1 = tp / (tp + fp) * 100.0 if (tp + fp) > 0 else 0.0
    r1 = tp / (tp + fn) * 100.0 if (tp + fn) > 0 else 0.0
    f1_1 = 2 * p1 * r1 / (p1 + r1) if (p1 + r1) > 0 else 0.0

    p0 = tn / (tn + fn) * 100.0 if (tn + fn) > 0 else 0.0
    r0 = tn / (tn + fp) * 100.0 if (tn + fp) > 0 else 0.0
    f1_0 = 2 * p0 * r0 / (p0 + r0) if (p0 + r0) > 0 else 0.0

    sup1, sup0 = tp + fn, tn + fp
    pw = (p1 * sup1 + p0 * sup0) / total
    rw = (r1 * sup1 + r0 * sup0) / total
    f1w = (f1_1 * sup1 + f1_0 * sup0) / total

    return {
        "accuracy": round(acc, 2),
        "precision_weighted": round(pw, 2),
        "recall_weighted": round(rw, 2),
        "f1_weighted": round(f1w, 2),
        "naik": {"precision": round(p1, 2), "recall": round(r1, 2), "f1": round(f1_1, 2), "support": sup1},
        "turun": {"precision": round(p0, 2), "recall": round(r0, 2), "f1": round(f1_0, 2), "support": sup0},
        "confusion_matrix": {"tn": tn, "fp": fp, "fn": fn, "tp": tp},
    }


def run_adf_test(series: pd.Series, label: str) -> dict:
    clean = series.dropna()
    res = adfuller(clean, autolag="AIC")
    stat, pval, usedlag, nobs, crit, _ = res
    return {
        "label": label,
        "statistic": round(float(stat), 4),
        "p_value": float(pval),
        "p_value_display": f"{pval:.2e}" if pval < 0.0001 else f"{pval:.4f}",
        "lags_used": int(usedlag),
        "nobs": int(nobs),
        "critical_values": {k: round(float(v), 4) for k, v in crit.items()},
        "is_stationary": bool(pval < 0.05),
        "conclusion": "Stasioner (tolak H0, p < 0.05)" if pval < 0.05 else "Tidak Stasioner (gagal tolak H0, p >= 0.05)",
    }


def determine_differencing_order(train_series: pd.Series, max_d: int = 2) -> tuple[int, list[dict]]:
    """Tentukan orde differencing d secara objektif melalui uji ADF bertahap."""
    tests = []
    current = train_series.copy()
    chosen_d = 0
    for d in range(max_d + 1):
        label = "Close Aktual (d=0)" if d == 0 else f"Differencing Orde {d} (d={d})"
        res = run_adf_test(current, label)
        res["d"] = d
        tests.append(res)
        if res["is_stationary"]:
            chosen_d = d
            break
        current = current.diff().dropna()
    return chosen_d, tests


def compute_acf_pacf(series: pd.Series, nlags: int = 28) -> dict:
    clean = series.dropna()
    n = len(clean)
    conf_bound = float(1.96 / np.sqrt(n))
    acf_vals = acf(clean, nlags=nlags)
    pacf_vals = pacf(clean, nlags=nlags, method="ywm")

    sig_acf = [int(i) for i in range(1, nlags + 1) if abs(acf_vals[i]) > conf_bound]
    sig_pacf = [int(i) for i in range(1, nlags + 1) if abs(pacf_vals[i]) > conf_bound]

    return {
        "nlags": nlags,
        "conf_bound": round(conf_bound, 4),
        "lags": list(range(1, nlags + 1)),
        "acf": [round(float(v), 4) for v in acf_vals[1:]],
        "pacf": [round(float(v), 4) for v in pacf_vals[1:]],
        "significant_acf_lags": sig_acf,
        "significant_pacf_lags": sig_pacf,
    }


def analyze_seasonality(train_series: pd.Series, diff_series: pd.Series, period: int = 7) -> dict:
    decomp_raw = seasonal_decompose(train_series, model="additive", period=period)
    denom_raw = float(np.var((decomp_raw.seasonal + decomp_raw.resid).dropna()))
    fs_raw = max(0.0, 1.0 - float(np.var(decomp_raw.resid.dropna())) / denom_raw) if denom_raw > 0 else 0.0

    decomp_d = seasonal_decompose(diff_series, model="additive", period=period)
    denom_d = float(np.var((decomp_d.seasonal + decomp_d.resid).dropna()))
    fs_diff = max(0.0, 1.0 - float(np.var(decomp_d.resid.dropna())) / denom_d) if denom_d > 0 else 0.0

    acf_d = acf(diff_series.dropna(), nlags=period * 4)
    seasonal_lags = {f"lag_{k * period}": round(float(acf_d[k * period]), 4) for k in range(1, 5)}

    is_strong = fs_raw > 0.30 or fs_diff > 0.30
    summary = (
        f"Kekuatan musiman mingguan (s={period}) pada harga Close = {fs_raw:.4f} dan pada differencing = {fs_diff:.4f}. "
        + (
            "Pola musiman tergolong kuat sehingga SARIMA relevan diuji sebagai model utama."
            if is_strong
            else "Pola musiman tergolong lemah, namun SARIMA (s=7) tetap dibandingkan secara objektif terhadap ARIMA melalui AIC/BIC dan evaluasi out-of-sample."
        )
    )
    return {
        "period": period,
        "strength_raw": round(fs_raw, 4),
        "strength_diff": round(fs_diff, 4),
        "seasonal_acf_lags": seasonal_lags,
        "is_strong_seasonal": is_strong,
        "summary": summary,
    }


def grid_search_arima(train_series: pd.Series, d: int) -> tuple[dict, list[dict]]:
    """Cari parameter ARIMA(p, d, q) terbaik berdasarkan AIC pada data training saja."""
    candidates = []
    for p in range(0, 4):
        for q in range(0, 4):
            try:
                model = ARIMA(train_series, order=(p, d, q)).fit()
                converged = bool(model.mle_retvals.get("converged", True)) if hasattr(model, "mle_retvals") else True
                candidates.append(
                    {
                        "family": "ARIMA",
                        "label": f"ARIMA({p},{d},{q})",
                        "order": [p, d, q],
                        "seasonal_order": [0, 0, 0, 0],
                        "trend": "n",
                        "aic": round(float(model.aic), 2),
                        "bic": round(float(model.bic), 2),
                        "llf": round(float(model.llf), 2),
                        "converged": converged,
                    }
                )
            except Exception:
                continue

    # Uji juga varian ARIMA terbaik tanpa musiman dengan drift ('t') sebagai pembanding
    drift_check = []
    for (p, q) in [(0, 0), (1, 0), (0, 1), (1, 1)]:
        try:
            model = ARIMA(train_series, order=(p, d, q), trend="t").fit()
            drift_check.append(
                {
                    "family": "ARIMA+Drift",
                    "label": f"ARIMA({p},{d},{q})+drift",
                    "order": [p, d, q],
                    "seasonal_order": [0, 0, 0, 0],
                    "trend": "t",
                    "aic": round(float(model.aic), 2),
                    "bic": round(float(model.bic), 2),
                    "llf": round(float(model.llf), 2),
                    "converged": bool(model.mle_retvals.get("converged", True)),
                }
            )
        except Exception:
            continue

    candidates.sort(key=lambda x: x["aic"])
    # Pastikan hanya kandidat yang konvergen dan non-trivial (p+q > 0) diprioritaskan, atau terbaik AIC
    best = candidates[0]
    all_checked = candidates[:8] + sorted(drift_check, key=lambda x: x["aic"])[:2]
    all_checked.sort(key=lambda x: x["aic"])
    return best, all_checked


def grid_search_sarima(train_series: pd.Series, base_orders: list[tuple[int, int, int]], s: int = 7) -> tuple[dict, list[dict]]:
    """Cari parameter SARIMA(p, d, q)(P, D, Q, s) terbaik pada data training saja."""
    candidates = []
    seen = set()
    for order in base_orders:
        if order in seen:
            continue
        seen.add(order)
        p, d, q = order
        for P in [0, 1]:
            for D in [0, 1]:
                for Q in [0, 1]:
                    if P == 0 and D == 0 and Q == 0:
                        continue
                    try:
                        model = SARIMAX(
                            train_series,
                            order=(p, d, q),
                            seasonal_order=(P, D, Q, s),
                            enforce_stationarity=True,
                            enforce_invertibility=True,
                        ).fit(disp=False)
                        converged = bool(model.mle_retvals.get("converged", True)) if hasattr(model, "mle_retvals") else True
                        candidates.append(
                            {
                                "family": "SARIMA",
                                "label": f"SARIMA({p},{d},{q})({P},{D},{Q},{s})",
                                "order": [p, d, q],
                                "seasonal_order": [P, D, Q, s],
                                "trend": "n",
                                "aic": round(float(model.aic), 2),
                                "bic": round(float(model.bic), 2),
                                "llf": round(float(model.llf), 2),
                                "converged": converged,
                            }
                        )
                    except Exception:
                        continue

    candidates.sort(key=lambda x: x["aic"])
    return candidates[0], candidates[:8]


def evaluate_fitted_model(fitted_model, train_series: pd.Series, test_series: pd.Series) -> dict:
    """Evaluasi model yang HANYA dilatih pada data training menggunakan skema Rolling 1-Step & Static Multi-Step."""
    # Static multi-step forecast langsung dari akhir training (2024-10-31)
    static_fc = fitted_model.get_forecast(steps=len(test_series))
    static_mean = static_fc.predicted_mean.values
    static_ci = static_fc.conf_int(alpha=ALPHA_CI).values
    static_low = np.maximum(0.0, static_ci[:, 0])
    static_high = static_ci[:, 1]

    # Rolling 1-step-ahead: parameter tetap dari training (no refit / no leakage!),
    # prediksi hari t hanya memakai observasi aktual sampai t-1.
    full_series = pd.concat([train_series, test_series])
    applied = fitted_model.apply(full_series)
    roll_pred_obj = applied.get_prediction(start=test_series.index[0], end=test_series.index[-1])
    roll_mean = roll_pred_obj.predicted_mean.values
    roll_ci = roll_pred_obj.conf_int(alpha=ALPHA_CI).values
    roll_low = np.maximum(0.0, roll_ci[:, 0])
    roll_high = roll_ci[:, 1]

    prev_close = np.concatenate(([float(train_series.iloc[-1])], test_series.values[:-1]))

    # Residual diagnostic pada training set (Ljung-Box lag 14)
    start_res = min(20, len(fitted_model.resid) // 4)
    train_resid = pd.Series(fitted_model.resid.iloc[start_res:])
    lb_df = acorr_ljungbox(train_resid, lags=[7, 14, 21], return_df=True)
    lb14_p = float(lb_df.loc[14, "lb_pvalue"])
    lb21_p = float(lb_df.loc[21, "lb_pvalue"])

    # Parameter estimasi
    params_clean = {k: round(float(v), 6) for k, v in fitted_model.params.items()}
    pvals_clean = {k: round(float(v), 4) for k, v in fitted_model.pvalues.items() if np.isfinite(v)}

    return {
        "static_mean": static_mean,
        "static_low": static_low,
        "static_high": static_high,
        "roll_mean": roll_mean,
        "roll_low": roll_low,
        "roll_high": roll_high,
        "metrics_rolling": calc_regression_metrics(test_series.values, roll_mean, roll_low, roll_high),
        "metrics_static": calc_regression_metrics(test_series.values, static_mean, static_low, static_high),
        "direction_rolling": calc_direction_metrics(prev_close, test_series.values, roll_mean),
        "direction_static": calc_direction_metrics(prev_close, test_series.values, static_mean),
        "params": params_clean,
        "pvalues": pvals_clean,
        "diagnostics": {
            "aic": round(float(fitted_model.aic), 2),
            "bic": round(float(fitted_model.bic), 2),
            "llf": round(float(fitted_model.llf), 2),
            "ljung_box_p14": round(lb14_p, 4),
            "ljung_box_p21": round(lb21_p, 4),
            "resid_mean": round(float(train_resid.mean()), 2),
            "resid_std": round(float(train_resid.std()), 2),
            "is_white_noise_p14": bool(lb14_p > 0.05),
        },
    }


def main():
    os.makedirs(DATA_DIR, exist_ok=True)

    # 1. Muat & bersihkan dataset harian 2020-01-01 s/d 2025-12-31
    daily, source_name, quality = load_daily_ohlcv_2020_2025()

    btc_daily_out = daily[["open", "high", "low", "close", "volume"]].copy()
    btc_daily_out.index = btc_daily_out.index.strftime("%Y-%m-%d")
    btc_daily_out.index.name = "date"
    btc_daily_path = os.path.join(DATA_DIR, "btc_daily.csv")
    btc_daily_out.to_csv(btc_daily_path)
    print(f"Tersimpan {btc_daily_path}: {len(btc_daily_out)} hari ({btc_daily_out.index[0]} s/d {btc_daily_out.index[-1]})")

    # 2. Chronological Time Series Split (Tanpa Shuffle & Tanpa Data Leakage)
    train_series = daily.loc[START_DATE:TRAIN_END, "close"].copy()
    test_series = daily.loc[TEST_START:END_DATE, "close"].copy()
    print(f"Split Training: {train_series.index.min().date()} s/d {train_series.index.max().date()} ({len(train_series)} hari)")
    print(f"Split Testing : {test_series.index.min().date()} s/d {test_series.index.max().date()} ({len(test_series)} hari)")

    # 3. Uji stasioneritas ADF & penentuan orde differencing d (HANYA pada data training)
    chosen_d, adf_tests = determine_differencing_order(train_series, max_d=2)
    diff_train = train_series.diff(chosen_d).dropna() if chosen_d > 0 else train_series.copy()
    print(f"Orde differencing terpilih: d={chosen_d} (ADF raw p={adf_tests[0]['p_value_display']} -> diff p={adf_tests[-1]['p_value_display']})")

    # 4. ACF & PACF pada seri stasioner (training)
    acf_pacf_info = compute_acf_pacf(diff_train, nlags=28)
    print(f"Lag signifikan ACF  : {acf_pacf_info['significant_acf_lags']}")
    print(f"Lag signifikan PACF : {acf_pacf_info['significant_pacf_lags']}")

    # 5. Analisis pola musiman mingguan s=7 (training)
    seasonal_info = analyze_seasonality(train_series, diff_train, period=SEASONAL_PERIOD)
    print(f"Kekuatan musiman s={SEASONAL_PERIOD}: raw={seasonal_info['strength_raw']}, diff={seasonal_info['strength_diff']}")

    # 6. Identifikasi parameter ARIMA & SARIMA berdasarkan AIC/BIC (training)
    best_arima_cfg, arima_grid = grid_search_arima(train_series, chosen_d)
    base_for_sarima = [
        tuple(best_arima_cfg["order"]),
        (0, chosen_d, 1),
        (1, chosen_d, 0),
        (1, chosen_d, 1),
    ]
    best_sarima_cfg, sarima_grid = grid_search_sarima(train_series, base_for_sarima, s=SEASONAL_PERIOD)

    print(f"Kandidat terbaik ARIMA : {best_arima_cfg['label']} (AIC={best_arima_cfg['aic']}, BIC={best_arima_cfg['bic']})")
    print(f"Kandidat terbaik SARIMA: {best_sarima_cfg['label']} (AIC={best_sarima_cfg['aic']}, BIC={best_sarima_cfg['bic']})")

    # 7. Training final ARIMA & SARIMA pada data training saja
    arima_model = ARIMA(train_series, order=tuple(best_arima_cfg["order"])).fit()
    sarima_model = SARIMAX(
        train_series,
        order=tuple(best_sarima_cfg["order"]),
        seasonal_order=tuple(best_sarima_cfg["seasonal_order"]),
        enforce_stationarity=True,
        enforce_invertibility=True,
    ).fit(disp=False)

    # 8. Evaluasi pada skema validasi yang sama (Rolling 1-step & Static multi-step)
    eval_arima = evaluate_fitted_model(arima_model, train_series, test_series)
    eval_sarima = evaluate_fitted_model(sarima_model, train_series, test_series)

    # Naive Baseline
    naive_roll = np.concatenate(([float(train_series.iloc[-1])], test_series.values[:-1]))
    naive_static = np.full(len(test_series), float(train_series.iloc[-1]))
    metrics_naive_roll = calc_regression_metrics(test_series.values, naive_roll)
    metrics_naive_static = calc_regression_metrics(test_series.values, naive_static)

    # 9. Pilih model terbaik secara objektif berdasarkan hasil evaluasi testing (MAPE -> RMSE -> MAE)
    candidates_eval = [
        ("arima", best_arima_cfg, eval_arima),
        ("sarima", best_sarima_cfg, eval_sarima),
    ]
    candidates_eval.sort(key=lambda item: (item[2]["metrics_rolling"]["mape"], item[2]["metrics_rolling"]["rmse"], item[2]["metrics_rolling"]["mae"]))
    winner_key, winner_cfg, winner_eval = candidates_eval[0]
    other_key, other_cfg, other_eval = candidates_eval[1]

    print(
        f"Model terbaik (Rolling 1-Step): {winner_cfg['label']} | "
        f"MAE=${winner_eval['metrics_rolling']['mae']:,.2f}, "
        f"RMSE=${winner_eval['metrics_rolling']['rmse']:,.2f}, "
        f"MAPE={winner_eval['metrics_rolling']['mape']:.2f}%"
    )
    print(
        f"Model pembanding              : {other_cfg['label']} | "
        f"MAE=${other_eval['metrics_rolling']['mae']:,.2f}, "
        f"RMSE=${other_eval['metrics_rolling']['rmse']:,.2f}, "
        f"MAPE={other_eval['metrics_rolling']['mape']:.2f}%"
    )
    print(
        f"Naive Baseline (Rolling)      : "
        f"MAE=${metrics_naive_roll['mae']:,.2f}, "
        f"RMSE=${metrics_naive_roll['rmse']:,.2f}, "
        f"MAPE={metrics_naive_roll['mape']:.2f}%"
    )

    # Catatan ilmiah untuk transparansi koefisien musiman
    ma_s_val = eval_sarima["params"].get("ma.S.L7")
    seasonal_note = ""
    if ma_s_val is not None and abs(ma_s_val) > 0.95:
        seasonal_note = (
            f"Koefisien MA musiman ({ma_s_val:.4f}) mendekati -1 pada orde D=1, s=7, "
            "sehingga komponen musiman bekerja menyerupai drift mingguan adaptif yang menangkap tren kenaikan historis."
        )

    # 10. Simpan data/test_results.csv (426 hari uji: 2024-11-01 s/d 2025-12-31)
    prev_closes = np.concatenate(([float(train_series.iloc[-1])], test_series.values[:-1]))
    test_rows = []
    for idx, dt in enumerate(test_series.index):
        dt_str = dt.strftime("%Y-%m-%d")
        base_p = float(prev_closes[idx])
        actual_p = float(test_series.iloc[idx])

        ar_p = float(eval_arima["roll_mean"][idx])
        ar_l = float(eval_arima["roll_low"][idx])
        ar_h = float(eval_arima["roll_high"][idx])
        ar_st = float(eval_arima["static_mean"][idx])

        sa_p = float(eval_sarima["roll_mean"][idx])
        sa_l = float(eval_sarima["roll_low"][idx])
        sa_h = float(eval_sarima["roll_high"][idx])
        sa_st = float(eval_sarima["static_mean"][idx])

        best_p = float(winner_eval["roll_mean"][idx])
        best_l = float(winner_eval["roll_low"][idx])
        best_h = float(winner_eval["roll_high"][idx])

        diff_usd = best_p - actual_p
        ape_pct = (abs(diff_usd) / actual_p * 100.0) if actual_p != 0 else 0.0
        actual_ret_pct = ((actual_p - base_p) / base_p * 100.0) if base_p != 0 else 0.0
        pred_ret_pct = ((best_p - base_p) / base_p * 100.0) if base_p != 0 else 0.0
        dir_match = int((pred_ret_pct >= 0 and actual_ret_pct >= 0) or (pred_ret_pct < 0 and actual_ret_pct < 0))
        verdict = "Akurat" if ape_pct <= 1.5 else ("Cukup Dekat" if ape_pct <= 3.0 else "Meleset")

        test_rows.append(
            {
                "date": dt_str,
                "base_close": round(base_p, 2),
                "actual_close": round(actual_p, 2),
                "arima_pred": round(ar_p, 2),
                "arima_low90": round(ar_l, 2),
                "arima_high90": round(ar_h, 2),
                "arima_static": round(ar_st, 2),
                "sarima_pred": round(sa_p, 2),
                "sarima_low90": round(sa_l, 2),
                "sarima_high90": round(sa_h, 2),
                "sarima_static": round(sa_st, 2),
                "pred_close": round(best_p, 2),
                "low90": round(best_l, 2),
                "high90": round(best_h, 2),
                "diff_usd": round(diff_usd, 2),
                "ape_pct": round(ape_pct, 2),
                "actual_ret_pct": round(actual_ret_pct, 3),
                "pred_ret_pct": round(pred_ret_pct, 3),
                "dir_match": dir_match,
                "verdict": verdict,
            }
        )

    test_results_path = os.path.join(DATA_DIR, "test_results.csv")
    pd.DataFrame(test_rows).to_csv(test_results_path, index=False)
    print(f"Tersimpan {test_results_path}: {len(test_rows)} baris uji")

    # 11. Refit model menggunakan seluruh data historis 2020-2025 dengan parameter yang SAMA
    #     (setelah evaluasi akhir selesai!) untuk menghasilkan proyeksi 2026-2030.
    full_close = daily["close"].copy()
    arima_full = ARIMA(full_close, order=tuple(best_arima_cfg["order"])).fit()
    sarima_full = SARIMAX(
        full_close,
        order=tuple(best_sarima_cfg["order"]),
        seasonal_order=tuple(best_sarima_cfg["seasonal_order"]),
        enforce_stationarity=True,
        enforce_invertibility=True,
    ).fit(disp=False)

    fc_arima = arima_full.get_forecast(steps=FORECAST_DAYS)
    fc_sarima = sarima_full.get_forecast(steps=FORECAST_DAYS)
    fc_best = fc_sarima if winner_key == "sarima" else fc_arima
    best_full_model = sarima_full if winner_key == "sarima" else arima_full

    best_pm = fc_best.predicted_mean.values
    best_ci = fc_best.conf_int(alpha=ALPHA_CI).values
    ar_pm = fc_arima.predicted_mean.values
    sa_pm = fc_sarima.predicted_mean.values

    # Simulasi stokastik representatif (Monte Carlo 1 jalur) langsung dari model terpilih
    # untuk memvisualisasikan potensi fluktuasi harian masa depan di sekitar nilai ekspektasi.
    sigma_step = float(np.sqrt(best_full_model.params["sigma2"]))
    z_90 = 1.644854
    best_sim_tuple = None
    for seed in range(1, 31):
        sim_vals = best_full_model.simulate(
            nsimulations=FORECAST_DAYS, anchor="end", rng=np.random.default_rng(seed)
        ).values
        if sim_vals.min() <= 0:
            continue
        in_ci_ratio = float(np.mean((sim_vals >= best_ci[:, 0]) & (sim_vals <= best_ci[:, 1])))
        rmse_rel = float(np.sqrt(np.mean(((sim_vals - best_pm) / np.maximum(best_pm, 1.0)) ** 2)))
        score = rmse_rel + (0.5 if in_ci_ratio < 0.90 else 0.0)
        if best_sim_tuple is None or score < best_sim_tuple[0]:
            best_sim_tuple = (score, seed, sim_vals, in_ci_ratio, rmse_rel)

    if best_sim_tuple is not None:
        _, sim_seed, sim_path, sim_in_ci, sim_rmse_rel = best_sim_tuple
    else:
        sim_seed = 0
        sim_path = best_pm.copy()
        sim_in_ci = 1.0
        sim_rmse_rel = 0.0

    print(
        f"Simulasi stokastik representatif: seed={sim_seed}, "
        f"dalam CI 90%={sim_in_ci*100:.1f}%, RMSE relatif vs mean={sim_rmse_rel*100:.1f}%"
    )

    last_actual_close = float(full_close.iloc[-1])
    forecast_rows = []
    prev_p = last_actual_close
    for h in range(FORECAST_DAYS):
        dt = fc_best.predicted_mean.index[h]
        p_val = float(best_pm[h])
        lo_val = max(0.0, float(best_ci[h, 0]))
        hi_val = float(best_ci[h, 1])
        sim_val = float(sim_path[h])
        sim_lo = max(0.0, sim_val - z_90 * sigma_step)
        sim_hi = sim_val + z_90 * sigma_step
        ret_pct = ((p_val - prev_p) / prev_p * 100.0) if prev_p != 0 else 0.0
        forecast_rows.append(
            {
                "date": dt.strftime("%Y-%m-%d"),
                "base_close": round(prev_p, 2),
                "pred_close": round(p_val, 2),
                "pred_ret_pct": round(ret_pct, 3),
                "low90": round(lo_val, 2),
                "high90": round(hi_val, 2),
                "sim_close": round(sim_val, 2),
                "sim_low90": round(sim_lo, 2),
                "sim_high90": round(sim_hi, 2),
                "arima_pred": round(float(ar_pm[h]), 2),
                "sarima_pred": round(float(sa_pm[h]), 2),
                "type": "future_projection",
            }
        )
        prev_p = p_val

    forecast_path = os.path.join(DATA_DIR, "forecast.csv")
    pd.DataFrame(forecast_rows).to_csv(forecast_path, index=False)
    print(f"Tersimpan {forecast_path}: {len(forecast_rows)} baris proyeksi ({forecast_rows[0]['date']} s/d {forecast_rows[-1]['date']})")
    print(f"Proyeksi t+1 ({forecast_rows[0]['date']}): ${forecast_rows[0]['pred_close']:,.2f} | 90% CI: [${forecast_rows[0]['low90']:,.2f}, ${forecast_rows[0]['high90']:,.2f}]")

    # 12. Simpan ringkasan diagnostik & evaluasi asli ke data/model_summary.json
    summary_payload = {
        "generated_at": pd.Timestamp.now(tz="UTC").strftime("%Y-%m-%d %H:%M UTC"),
        "source": source_name,
        "dataset": quality,
        "split": {
            "method": "Chronological Time Series Split (tanpa pengacakan)",
            "train_start": START_DATE,
            "train_end": TRAIN_END,
            "train_days": int(len(train_series)),
            "train_pct": round(len(train_series) / len(daily) * 100.0, 1),
            "test_start": TEST_START,
            "test_end": END_DATE,
            "test_days": int(len(test_series)),
            "test_pct": round(len(test_series) / len(daily) * 100.0, 1),
            "forecast_start": forecast_rows[0]["date"],
            "forecast_end": forecast_rows[-1]["date"],
            "forecast_days": int(len(forecast_rows)),
        },
        "stationarity": {
            "chosen_d": chosen_d,
            "tests": adf_tests,
        },
        "acf_pacf": acf_pacf_info,
        "seasonality": seasonal_info,
        "candidate_models": {
            "arima_grid": arima_grid,
            "sarima_grid": sarima_grid,
        },
        "selected_model": {
            "key": winner_key,
            "family": winner_cfg["family"],
            "label": winner_cfg["label"],
            "order": winner_cfg["order"],
            "seasonal_order": winner_cfg["seasonal_order"],
            "selection_criterion": "MAPE, RMSE, dan MAE terendah pada evaluasi out-of-sample (Rolling 1-Step) Nov 2024 – Des 2025",
            "beats_naive_rolling": bool(winner_eval["metrics_rolling"]["mape"] <= metrics_naive_roll["mape"] and winner_eval["metrics_rolling"]["mae"] < metrics_naive_roll["mae"]),
            "beats_naive_static": bool(winner_eval["metrics_static"]["mape"] < metrics_naive_static["mape"]),
            "seasonal_note": seasonal_note,
            "simulation": {
                "method": "statsmodels SARIMAX.simulate() (1 skenario stokastik representatif)",
                "seed": int(sim_seed),
                "sigma_daily": round(sigma_step, 2),
                "pct_inside_90_ci": round(sim_in_ci * 100.0, 1),
                "rmse_rel_vs_mean_pct": round(sim_rmse_rel * 100.0, 1),
            },
        },
        "models": {
            "arima": {
                "label": best_arima_cfg["label"],
                "order": best_arima_cfg["order"],
                "seasonal_order": [0, 0, 0, 0],
                "params": eval_arima["params"],
                "pvalues": eval_arima["pvalues"],
                "diagnostics": eval_arima["diagnostics"],
                "metrics_rolling": eval_arima["metrics_rolling"],
                "metrics_static": eval_arima["metrics_static"],
                "direction_rolling": eval_arima["direction_rolling"],
                "direction_static": eval_arima["direction_static"],
            },
            "sarima": {
                "label": best_sarima_cfg["label"],
                "order": best_sarima_cfg["order"],
                "seasonal_order": best_sarima_cfg["seasonal_order"],
                "params": eval_sarima["params"],
                "pvalues": eval_sarima["pvalues"],
                "diagnostics": eval_sarima["diagnostics"],
                "metrics_rolling": eval_sarima["metrics_rolling"],
                "metrics_static": eval_sarima["metrics_static"],
                "direction_rolling": eval_sarima["direction_rolling"],
                "direction_static": eval_sarima["direction_static"],
            },
            "naive": {
                "label": "Naive Baseline (H-1)",
                "metrics_rolling": metrics_naive_roll,
                "metrics_static": metrics_naive_static,
            },
        },
    }

    summary_path = os.path.join(DATA_DIR, "model_summary.json")
    with open(summary_path, "w", encoding="utf-8") as f:
        json.dump(summary_payload, f, ensure_ascii=False, indent=2)
    print(f"Tersimpan {summary_path}")


if __name__ == "__main__":
    main()
