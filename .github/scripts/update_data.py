"""Generate static CSV datasets for the GitHub Pages Bitcoin Forecasting Dashboard.

Outputs:
  - data/btc_daily.csv : Daily OHLCV history (2016-01-01 to latest closed UTC day)
  - data/test_2025.csv : Out-of-sample evaluation on Nov-Dec 2025 (Train: Jan-Oct 2025)
  - data/forecast.csv  : Walk-forward 2026 validation + recursive 5-year daily forecast
"""

import glob
import json
import os
import urllib.request
import warnings

import kagglehub
import numpy as np
import pandas as pd
from sklearn.linear_model import Ridge
from sklearn.pipeline import Pipeline
from sklearn.preprocessing import StandardScaler
from xgboost import XGBRegressor

warnings.filterwarnings("ignore")

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
DATA_DIR = os.path.join(ROOT_DIR, "data")

RAW_SIGNALS = [
    "close_vs_vwap",
    "intraday_rv",
    "buy_vol_ratio",
    "last_4h_ret",
    "ret_lag_1",
    "ret_lag_2",
    "ret_lag_3",
    "ret_lag_5",
    "ret_lag_7",
    "ret_mean_5",
    "ret_mean_14",
    "ret_mean_30",
    "rv_mean_5",
    "rv_mean_14",
    "rv_spike_14",
    "ema_dist_7",
    "ema_dist_14",
    "ema_dist_30",
    "rsi_7",
    "rsi_14",
    "hl_pct",
    "close_pos_in_hl",
    "vol_ratio_14",
]
FEATURE_COLS = RAW_SIGNALS + ["day_of_week", "is_weekend"]


def locate_kaggle_csv() -> str:
    kaggle_input = glob.glob("/kaggle/input/**/btcusd_1-min_data.csv", recursive=True)
    local_cache = glob.glob(
        os.path.expanduser("~/.cache/kagglehub/**/btcusd_1-min_data.csv"), recursive=True
    )
    if kaggle_input:
        return sorted(kaggle_input)[-1]
    if local_cache and not os.environ.get("FORCE_KAGGLE_DOWNLOAD"):
        return sorted(local_cache)[-1]
    print("Mengunduh dataset terbaru dari Kaggle via kagglehub...")
    download_dir = kagglehub.dataset_download("mczielinski/bitcoin-historical-data")
    csvs = glob.glob(os.path.join(download_dir, "*.csv"))
    if not csvs:
        raise FileNotFoundError(f"File CSV tidak ditemukan di {download_dir}")
    return sorted(csvs)[-1]


def fetch_kraken_daily(timeout: int = 10) -> pd.DataFrame | None:
    """Ambil candle harian BTC-USD terbaru dari Kraken API sebagai pelengkap jika lebih baru dari Kaggle."""
    try:
        url = "https://api.kraken.com/0/public/OHLC?pair=XBTUSD&interval=1440"
        req = urllib.request.Request(url, headers={"User-Agent": "Mozilla/5.0"})
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
        if payload.get("error"):
            return None
        pair_key = [k for k in payload["result"].keys() if k != "last"][0]
        df = pd.DataFrame(
            payload["result"][pair_key],
            columns=["Timestamp", "Open", "High", "Low", "Close", "VWAP", "Volume", "Trades"],
        )
        for col in ["Timestamp", "Open", "High", "Low", "Close", "VWAP", "Volume"]:
            df[col] = pd.to_numeric(df[col], errors="coerce")
        df["Datetime"] = pd.to_datetime(df["Timestamp"], unit="s", utc=True)
        df = df.sort_values("Datetime").drop_duplicates("Datetime").set_index("Datetime")
        today_utc = pd.Timestamp.now(tz="UTC").normalize()
        return df[df.index < today_utc]
    except Exception:
        return None


def build_features(df_in: pd.DataFrame) -> pd.DataFrame:
    out = df_in.copy()
    for lag in [1, 2, 3, 5, 7]:
        out[f"ret_lag_{lag}"] = out["log_ret"].shift(lag - 1)
    for win in [5, 14, 30]:
        out[f"ret_mean_{win}"] = out["log_ret"].rolling(win).mean()
        out[f"rv_mean_{win}"] = out["intraday_rv"].rolling(win).mean()
    out["rv_spike_14"] = out["intraday_rv"] / out["rv_mean_14"].replace(0, np.nan)
    for span in [7, 14, 30]:
        ema = out["Close"].ewm(span=span, adjust=False).mean()
        out[f"ema_dist_{span}"] = (out["Close"] / ema) - 1.0
    for period in [7, 14]:
        delta = out["Close"].diff()
        gain = delta.clip(lower=0).ewm(alpha=1 / period, adjust=False).mean()
        loss = (-delta.clip(upper=0)).ewm(alpha=1 / period, adjust=False).mean()
        rs = gain / loss.replace(0, np.nan)
        out[f"rsi_{period}"] = (100.0 - (100.0 / (1.0 + rs))) / 100.0
    hl_range = (out["High"] - out["Low"]).replace(0, np.nan)
    out["hl_pct"] = (out["High"] - out["Low"]) / out["Close"]
    out["close_pos_in_hl"] = ((out["Close"] - out["Low"]) / hl_range).fillna(0.5)
    out["vol_ratio_14"] = out["Volume"] / out["Volume"].rolling(14).mean().replace(0, np.nan)
    return out


def fit_ensemble(X_tr: pd.DataFrame, y_tr: pd.Series):
    low_q, high_q = y_tr.quantile(0.02), y_tr.quantile(0.98)
    y_clean = y_tr.clip(lower=low_q, upper=high_q)

    ridge_pipe = Pipeline([("scaler", StandardScaler()), ("ridge", Ridge(alpha=50.0))])
    xgb = XGBRegressor(
        n_estimators=90,
        max_depth=3,
        learning_rate=0.025,
        subsample=0.8,
        colsample_bytree=0.8,
        reg_alpha=0.8,
        reg_lambda=4.5,
        objective="reg:pseudohubererror",
        random_state=42,
        n_jobs=-1,
    )
    ridge_pipe.fit(X_tr, y_clean)
    xgb.fit(X_tr, y_clean, verbose=False)
    return ridge_pipe, xgb


def predict_ensemble(ridge_pipe, xgb, X_te: pd.DataFrame) -> np.ndarray:
    return 0.5 * ridge_pipe.predict(X_te) + 0.5 * xgb.predict(X_te)


def main():
    os.makedirs(DATA_DIR, exist_ok=True)
    csv_path = locate_kaggle_csv()
    print(f"Membaca dataset Kaggle: {csv_path}")

    # Baca per chunk agar hemat RAM: simpan 2016+ untuk btc_daily.csv dan 2024-11+ (1-menit) untuk fitur mikrostruktur
    start_2016_s = pd.Timestamp("2016-01-01 00:00:00", tz="UTC").timestamp()
    start_buf_s = pd.Timestamp("2024-11-01 00:00:00", tz="UTC").timestamp()

    daily_chunks = []
    min_chunks = []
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

        sub_2016 = chunk[chunk["Timestamp"] >= start_2016_s * mult].copy()
        if not sub_2016.empty:
            sub_2016["Date"] = pd.to_datetime(sub_2016["Timestamp"], unit=ts_unit, utc=True).dt.floor("D")
            sub_2016 = sub_2016.sort_values("Timestamp")
            agg_part = (
                sub_2016.groupby("Date")
                .agg(
                    Open=("Open", "first"),
                    High=("High", "max"),
                    Low=("Low", "min"),
                    Close=("Close", "last"),
                    Volume=("Volume", "sum"),
                    min_count=("Close", "count"),
                )
            )
            daily_chunks.append(agg_part)

        sub_buf = chunk[chunk["Timestamp"] >= start_buf_s * mult].copy()
        if not sub_buf.empty:
            min_chunks.append(sub_buf)

    # Gabungkan data harian 2016 s.d. terbaru (perhatikan batas chunk agar Open/High/Low/Close akurat)
    daily_all = pd.concat(daily_chunks).sort_index()
    daily_all = (
        daily_all.groupby(level=0)
        .agg(
            Open=("Open", "first"),
            High=("High", "max"),
            Low=("Low", "min"),
            Close=("Close", "last"),
            Volume=("Volume", "sum"),
            min_count=("min_count", "sum"),
        )
        .sort_index()
    )
    if len(daily_all) > 1 and daily_all["min_count"].iloc[-1] < 1200:
        daily_all = daily_all.iloc[:-1]

    # Proses data 1-menit mulai Nov 2024 untuk fitur mikrostruktur
    df_sub = pd.concat(min_chunks, ignore_index=True)
    df_sub["Datetime"] = pd.to_datetime(df_sub["Timestamp"], unit=ts_unit, utc=True)
    df_sub = df_sub.sort_values("Datetime").drop_duplicates("Datetime").set_index("Datetime")
    price_cols = ["Open", "High", "Low", "Close"]
    df_sub[price_cols] = df_sub[price_cols].replace(0, np.nan).ffill().bfill()
    df_sub["Volume"] = df_sub["Volume"].fillna(0.0)
    df_sub["min_ret"] = np.log(df_sub["Close"] / df_sub["Close"].shift(1)).fillna(0.0)
    df_sub["min_ret_sq"] = df_sub["min_ret"] ** 2
    df_sub["typ_price_vol"] = ((df_sub["High"] + df_sub["Low"] + df_sub["Close"]) / 3.0) * df_sub["Volume"]
    df_sub["buy_vol"] = np.where(df_sub["Close"] >= df_sub["Open"], df_sub["Volume"], 0.0)

    daily_hist = df_sub.resample("1D").agg(
        Open=("Open", "first"),
        High=("High", "max"),
        Low=("Low", "min"),
        Close=("Close", "last"),
        Volume=("Volume", "sum"),
        tp_vol_sum=("typ_price_vol", "sum"),
        rv_sum=("min_ret_sq", "sum"),
        buy_vol_sum=("buy_vol", "sum"),
        min_count=("Close", "count"),
    ).dropna(subset=["Close"])

    if len(daily_hist) > 1 and daily_hist["min_count"].iloc[-1] < 1200:
        daily_hist = daily_hist.iloc[:-1]

    late_session = df_sub[df_sub.index.hour >= 20].resample("1D").agg(
        late_open=("Open", "first"),
        late_close=("Close", "last"),
    )
    daily_hist["last_4h_ret"] = (
        np.log(late_session["late_close"] / late_session["late_open"])
        .reindex(daily_hist.index)
        .fillna(0.0)
    )
    daily_hist["VWAP"] = np.where(
        daily_hist["Volume"] > 0,
        daily_hist["tp_vol_sum"] / daily_hist["Volume"],
        daily_hist["Close"],
    )
    daily_hist["close_vs_vwap"] = (daily_hist["Close"] / daily_hist["VWAP"]) - 1.0
    daily_hist["intraday_rv"] = np.sqrt(daily_hist["rv_sum"]).clip(lower=1e-4)
    daily_hist["buy_vol_ratio"] = np.where(
        daily_hist["Volume"] > 0,
        daily_hist["buy_vol_sum"] / daily_hist["Volume"],
        0.5,
    )

    # Sinkronisasi hari terbaru dari Kraken API apabila lebih baru daripada CSV Kaggle
    kraken_df = fetch_kraken_daily()
    if kraken_df is not None and not kraken_df.empty:
        extra = kraken_df[kraken_df.index > daily_hist.index.max()].copy()
        if not extra.empty:
            print(f"Menambahkan {len(extra)} hari terbaru dari Kraken API...")
            parkinson = np.sqrt(
                (1.0 / (4.0 * np.log(2.0))) * (np.log(extra["High"] / extra["Low"]) ** 2)
            ).clip(lower=1e-4)
            extra["intraday_rv"] = parkinson
            extra["VWAP"] = np.where(
                extra["VWAP"] > 0, extra["VWAP"], (extra["High"] + extra["Low"] + extra["Close"]) / 3.0
            )
            extra["close_vs_vwap"] = (extra["Close"] / extra["VWAP"]) - 1.0
            hl_e = (extra["High"] - extra["Low"]).replace(0, np.nan)
            extra["buy_vol_ratio"] = ((extra["Close"] - extra["Low"]) / hl_e).fillna(0.5)
            extra["last_4h_ret"] = np.log(extra["Close"] / extra["Open"]).fillna(0.0) * 0.35

            keep_cols = ["Open", "High", "Low", "Close", "Volume", "intraday_rv", "close_vs_vwap", "buy_vol_ratio", "last_4h_ret"]
            daily_hist = pd.concat([daily_hist[keep_cols], extra[keep_cols]])

            extra_all = extra[["Open", "High", "Low", "Close", "Volume"]].copy()
            extra_all["min_count"] = 1440
            daily_all = pd.concat([daily_all, extra_all])

    daily_hist["log_ret"] = np.log(daily_hist["Close"] / daily_hist["Close"].shift(1))
    daily_feat = build_features(daily_hist)

    # Simpan data/btc_daily.csv (2016 s.d. terbaru)
    btc_daily_out = daily_all[["Open", "High", "Low", "Close", "Volume"]].copy()
    btc_daily_out.index = btc_daily_out.index.strftime("%Y-%m-%d")
    btc_daily_out.index.name = "date"
    btc_daily_out = btc_daily_out.rename(columns=str.lower)
    for c in ["open", "high", "low", "close"]:
        btc_daily_out[c] = btc_daily_out[c].round(2)
    btc_daily_out["volume"] = btc_daily_out["volume"].round(4)
    btc_daily_path = os.path.join(DATA_DIR, "btc_daily.csv")
    btc_daily_out.to_csv(btc_daily_path)
    print(f"Tersimpan {btc_daily_path}: {len(btc_daily_out)} hari ({btc_daily_out.index[0]} s/d {btc_daily_out.index[-1]})")

    # Bangun dataset supervised (shift 1 hari agar bebas data leakage)
    sup = daily_feat[RAW_SIGNALS].shift(1).copy()
    sup["day_of_week"] = sup.index.dayofweek
    sup["is_weekend"] = (sup.index.dayofweek >= 5).astype(int)
    sup["Base_Close"] = daily_feat["Close"].shift(1)
    sup["Actual_Close"] = daily_feat["Close"]
    sup["Target_Log_Ret"] = np.log(sup["Actual_Close"] / sup["Base_Close"])
    sup = sup.dropna().copy()

    train_df = sup.loc["2025-01-01":"2025-10-31"].copy()
    test_df = sup.loc["2025-11-01":"2025-12-31"].copy()
    window_size = len(train_df)

    # Model statis (hanya dilatih pada Jan-Okt 2025)
    r_st, x_st = fit_ensemble(train_df[FEATURE_COLS], train_df["Target_Log_Ret"])
    static_ret_preds = predict_ensemble(r_st, x_st, test_df[FEATURE_COLS])

    # Walk-Forward untuk seluruh data mulai 2025-11-01 hingga hari terakhir di dataset
    eval_seq = sup.loc["2025-01-01":].copy()
    test_start_idx = eval_seq.index.get_loc(test_df.index[0])

    norm_err = list(
        (train_df["Target_Log_Ret"].iloc[-45:].abs() / train_df["intraday_rv"].iloc[-45:].clip(lower=1e-4)).values
    )

    test_2025_rows = []
    wf_2026_rows = []

    for step_idx, i in enumerate(range(test_start_idx, len(eval_seq))):
        win_df = eval_seq.iloc[i - window_size : i]
        row_te = eval_seq.iloc[[i]]
        dt = row_te.index[0]
        dt_str = dt.strftime("%Y-%m-%d")

        r_m, x_m = fit_ensemble(win_df[FEATURE_COLS], win_df["Target_Log_Ret"])
        wf_val = float(predict_ensemble(r_m, x_m, row_te[FEATURE_COLS])[0])

        sigma_day = max(float(row_te["intraday_rv"].iloc[0]), 1e-4)
        base_p = float(row_te["Base_Close"].iloc[0])
        actual_p = float(row_te["Actual_Close"].iloc[0])
        actual_r = float(row_te["Target_Log_Ret"].iloc[0])

        q90 = float(np.quantile(norm_err[-45:], 0.90))
        wf_p = base_p * np.exp(wf_val)
        low90 = wf_p * np.exp(-q90 * sigma_day)
        high90 = wf_p * np.exp(+q90 * sigma_day)

        norm_err.append(abs(actual_r - wf_val) / sigma_day)

        pred_ret_pct = (np.exp(wf_val) - 1.0) * 100.0
        actual_ret_pct = (np.exp(actual_r) - 1.0) * 100.0
        diff_usd = wf_p - actual_p
        ape_pct = abs(diff_usd) / actual_p * 100.0
        dir_match = int((wf_val >= 0 and actual_r >= 0) or (wf_val < 0 and actual_r < 0))
        verdict = "Akurat" if ape_pct <= 1.5 else ("Cukup Dekat" if ape_pct <= 3.0 else "Meleset")

        if dt_str <= "2025-12-31":
            st_val = float(static_ret_preds[step_idx])
            st_p = base_p * np.exp(st_val)
            test_2025_rows.append(
                {
                    "date": dt_str,
                    "base_close": round(base_p, 2),
                    "actual_close": round(actual_p, 2),
                    "pred_close": round(wf_p, 2),
                    "static_pred": round(st_p, 2),
                    "low90": round(low90, 2),
                    "high90": round(high90, 2),
                    "diff_usd": round(diff_usd, 2),
                    "ape_pct": round(ape_pct, 2),
                    "actual_ret_pct": round(actual_ret_pct, 3),
                    "pred_ret_pct": round(pred_ret_pct, 3),
                    "dir_match": dir_match,
                    "verdict": verdict,
                }
            )
        else:
            wf_2026_rows.append(
                {
                    "date": dt_str,
                    "base_close": round(base_p, 2),
                    "pred_close": round(wf_p, 2),
                    "pred_ret_pct": round(pred_ret_pct, 3),
                    "low90": round(low90, 2),
                    "high90": round(high90, 2),
                    "type": "walk_forward_hist",
                }
            )

    test_2025_path = os.path.join(DATA_DIR, "test_2025.csv")
    pd.DataFrame(test_2025_rows).to_csv(test_2025_path, index=False)
    print(f"Tersimpan {test_2025_path}: {len(test_2025_rows)} hari uji Nov-Des 2025")

    # Proyeksi rekursif masa depan hingga 5 tahun ke depan (1826 hari)
    # Menggunakan peluruhan eksponensial (horizon damping): jangka pendek didominasi ensemble Ridge+XGBoost,
    # lalu secara bertahap berkonvergensi ke drift historis jangka panjang (2021–terbaru) agar proyeksi 5 tahun realistis.
    final_win = sup.iloc[-window_size:]
    r_fin, x_fin = fit_ensemble(final_win[FEATURE_COLS], final_win["Target_Log_Ret"])

    modern_slice = daily_all.loc["2021-01-01":, "Close"]
    if len(modern_slice) < 365:
        modern_slice = daily_all["Close"]
    modern_log_ret = np.log(modern_slice / modern_slice.shift(1)).dropna()
    long_term_drift = float(np.clip(modern_log_ret.mean(), 0.0001, 0.0006))

    hist_cols = [
        "Open", "High", "Low", "Close", "Volume",
        "intraday_rv", "close_vs_vwap", "buy_vol_ratio", "last_4h_ret", "log_ret",
    ]
    hist_ext = daily_hist[hist_cols].iloc[-120:].copy()
    last_obs_dt = hist_ext.index[-1]
    bs = float(hist_ext["intraday_rv"].iloc[-14:].mean())
    bv = float(hist_ext["Volume"].iloc[-14:].mean())
    q90_fut = float(np.quantile(norm_err[-45:], 0.90))

    future_rows = []
    cur_dt = last_obs_dt
    for h in range(1, 1827):  # ~5 tahun (1826 hari)
        next_dt = cur_dt + pd.Timedelta(days=1)
        fn = build_features(hist_ext.iloc[-90:]).iloc[[-1]][RAW_SIGNALS].copy()
        fn.index = [next_dt]
        fn["day_of_week"] = next_dt.dayofweek
        fn["is_weekend"] = int(next_dt.dayofweek >= 5)
        fn = fn[FEATURE_COLS].fillna(0.0)

        short_ret = float(predict_ensemble(r_fin, x_fin, fn)[0])
        w_short = float(np.exp(-(h - 1) / 14.0))
        pr = w_short * short_ret + (1.0 - w_short) * long_term_drift

        prev_close = float(hist_ext["Close"].iloc[-1])
        new_close = prev_close * np.exp(pr)
        margin = q90_fut * bs * np.sqrt(h)

        future_rows.append(
            {
                "date": next_dt.strftime("%Y-%m-%d"),
                "base_close": round(prev_close, 2),
                "pred_close": round(new_close, 2),
                "pred_ret_pct": round((np.exp(pr) - 1.0) * 100.0, 3),
                "low90": round(new_close * np.exp(-margin), 2),
                "high90": round(new_close * np.exp(+margin), 2),
                "type": "future_projection",
            }
        )

        new_row = pd.DataFrame(
            {
                "Open": [prev_close],
                "High": [max(prev_close, new_close) * (1 + bs / 2)],
                "Low": [min(prev_close, new_close) * (1 - bs / 2)],
                "Close": [new_close],
                "Volume": [bv],
                "intraday_rv": [bs],
                "close_vs_vwap": [0.0],
                "buy_vol_ratio": [0.5],
                "last_4h_ret": [0.0],
                "log_ret": [pr],
            },
            index=[next_dt],
        )
        hist_ext = pd.concat([hist_ext.iloc[-119:], new_row])
        cur_dt = next_dt

    forecast_all = pd.DataFrame(wf_2026_rows + future_rows)
    forecast_path = os.path.join(DATA_DIR, "forecast.csv")
    forecast_all.to_csv(forecast_path, index=False)
    print(
        f"Tersimpan {forecast_path}: {len(wf_2026_rows)} baris validasi 2026 + "
        f"{len(future_rows)} baris proyeksi masa depan (s/d {future_rows[-1]['date']})"
    )
    print(f"Proyeksi 1 hari ({future_rows[0]['date']}): ${future_rows[0]['pred_close']:,.2f}")
    print(f"Proyeksi 1 tahun ({future_rows[364]['date']}): ${future_rows[364]['pred_close']:,.2f}")
    print(f"Proyeksi 5 tahun ({future_rows[-1]['date']}): ${future_rows[-1]['pred_close']:,.2f}")


if __name__ == "__main__":
    main()
