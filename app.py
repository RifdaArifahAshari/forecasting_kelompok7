import json
import os
from flask import Flask, Response, jsonify, render_template, request
from bokeh.resources import CDN

from charts import render_dashboard_bokeh

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
PAYLOAD_PATH = os.path.join(BASE_DIR, "data", "dashboard_payload.json")
CSV_PATH = os.path.join(BASE_DIR, "data", "test_predictions_nov_dec_2025.csv")

app = Flask(__name__)


def load_payload() -> dict:
    if not os.path.exists(PAYLOAD_PATH):
        raise FileNotFoundError(
            f"File '{PAYLOAD_PATH}' belum ditemukan. Jalankan 'bitcoin_forecasting_2025.ipynb' terlebih dahulu."
        )
    with open(PAYLOAD_PATH, "r", encoding="utf-8") as f:
        return json.load(f)


def classify_verdict(ape: float) -> dict:
    if ape <= 1.5:
        return {"label": "Akurat", "level": "ok"}
    if ape <= 3.0:
        return {"label": "Cukup Dekat", "level": "warn"}
    return {"label": "Meleset", "level": "bad"}


def format_record_for_mode(rec: dict, mode: str) -> dict:
    pred = rec["wf_pred"] if mode == "wf" else rec["st_pred"]
    ret_pct = rec["wf_ret_pct"] if mode == "wf" else rec["st_ret_pct"]
    low90 = rec["wf_low90"] if mode == "wf" else rec["st_low90"]
    high90 = rec["wf_high90"] if mode == "wf" else rec["st_high90"]
    diff_usd = rec["wf_diff_usd"] if mode == "wf" else rec["st_diff_usd"]
    ape = rec["wf_ape"] if mode == "wf" else rec["st_ape"]
    verdict = classify_verdict(ape)
    dir_match = (ret_pct >= 0 and rec["actual_ret_pct"] >= 0) or (ret_pct < 0 and rec["actual_ret_pct"] < 0)

    return {
        "date": rec["date"],
        "base_close": rec["base_close"],
        "actual_close": rec["actual_close"],
        "actual_ret_pct": rec["actual_ret_pct"],
        "pred_close": pred,
        "pred_ret_pct": ret_pct,
        "low90": low90,
        "high90": high90,
        "diff_usd": diff_usd,
        "ape": ape,
        "within_90": low90 <= rec["actual_close"] <= high90,
        "dir_match": dir_match,
        "verdict_label": verdict["label"],
        "verdict_level": verdict["level"],
        "vwap_dist_pct": rec["vwap_dist_pct"],
        "intraday_rv_pct": rec["intraday_rv_pct"],
        "buy_vol_pct": rec["buy_vol_pct"],
        "last_4h_pct": rec["last_4h_pct"],
        "rsi_14": rec["rsi_14"],
    }


@app.route("/")
def index():
    payload = load_payload()
    mode = request.args.get("mode", "wf").strip().lower()
    if mode not in ("wf", "st"):
        mode = "wf"

    flt = request.args.get("flt", "all").strip().lower()
    if flt not in ("all", "ok", "warn", "bad"):
        flt = "all"

    records = payload["records"]
    date_list = [r["date"] for r in records]
    default_date = payload.get("default_date", date_list[0])

    req_date = request.args.get("date", default_date).strip()
    is_next_focus = req_date.lower() == "next"

    if not is_next_focus and req_date in date_list:
        selected_date = req_date
    else:
        selected_date = default_date

    cur_idx = date_list.index(selected_date)
    prev_date = date_list[max(0, cur_idx - 1)]
    next_date_step = date_list[min(len(date_list) - 1, cur_idx + 1)]

    formatted_rows = [format_record_for_mode(r, mode) for r in records]
    selected_row = next(r for r in formatted_rows if r["date"] == selected_date)

    total_days = max(len(formatted_rows), 1)
    c_ok = sum(1 for r in formatted_rows if r["verdict_level"] == "ok")
    c_warn = sum(1 for r in formatted_rows if r["verdict_level"] == "warn")
    c_bad = sum(1 for r in formatted_rows if r["verdict_level"] == "bad")
    verdict_stats = {
        "ok_count": c_ok,
        "ok_pct": round(c_ok / total_days * 100.0, 1),
        "warn_count": c_warn,
        "warn_pct": round(c_warn / total_days * 100.0, 1),
        "bad_count": c_bad,
        "bad_pct": round(c_bad / total_days * 100.0, 1),
    }

    if flt == "all":
        filtered_rows = list(reversed(formatted_rows))
    else:
        filtered_rows = [r for r in reversed(formatted_rows) if r["verdict_level"] == flt]

    bokeh_script, bokeh_divs = render_dashboard_bokeh(
        payload,
        selected_date=None if is_next_focus else selected_date,
        mode=mode,
    )

    return render_template(
        "index.html",
        payload=payload,
        summary_active=payload["summary"][mode],
        cls_active=payload["classification"][mode],
        verdict_stats=verdict_stats,
        mode=mode,
        flt=flt,
        is_next_focus=is_next_focus,
        selected_date=selected_date,
        selected_row=selected_row,
        prev_date=prev_date,
        next_date_step=next_date_step,
        min_date=date_list[0],
        max_date=date_list[-1],
        table_rows=filtered_rows,
        bokeh_script=bokeh_script,
        bokeh_divs=bokeh_divs,
        bokeh_css=CDN.render_css(),
        bokeh_js=CDN.render_js(),
    )


@app.route("/api/inspect")
def api_inspect():
    payload = load_payload()
    mode = request.args.get("mode", "wf").strip().lower()
    if mode not in ("wf", "st"):
        mode = "wf"
    date_q = request.args.get("date", "").strip()
    if date_q.lower() == "next":
        return jsonify({"valid": True, "is_next": True, "data": payload["next_day"]})

    match = next((r for r in payload["records"] if r["date"] == date_q), None)
    if not match:
        return jsonify({"valid": False, "error": "Tanggal tidak ditemukan pada periode uji Nov–Des 2025."}), 404
    return jsonify({"valid": True, "is_next": False, "data": format_record_for_mode(match, mode)})


@app.route("/download-csv")
def download_csv():
    if not os.path.exists(CSV_PATH):
        return Response("File CSV belum tersedia.", status=404)
    with open(CSV_PATH, "r", encoding="utf-8") as f:
        csv_data = f.read()
    return Response(
        csv_data,
        mimetype="text/csv",
        headers={"Content-Disposition": "attachment; filename=prediksi_bitcoin_nov_des_2025.csv"},
    )


if __name__ == "__main__":
    port = int(os.environ.get("PORT", 5000))
    app.run(host="127.0.0.1", port=port, debug=True)
