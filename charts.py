from math import pi
import pandas as pd
from bokeh.embed import components
from bokeh.models import (
    Band,
    BoxAnnotation,
    ColumnDataSource,
    HoverTool,
    LabelSet,
    NumeralTickFormatter,
    Range1d,
    Span,
)
from bokeh.plotting import figure
from bokeh.transform import cumsum


PALETTE = {
    "teal": "#0D9488",
    "teal_dark": "#0F766E",
    "blue": "#0284C7",
    "slate_dark": "#1E293B",
    "slate_mid": "#64748B",
    "slate_light": "#CBD5E1",
    "amber": "#D97706",
    "coral": "#E11D48",
    "grid": "#E2E8F0",
    "bg": "#FFFFFF",
}


def style_bi_figure(p):
    """Gaya bersih tanpa judul ganda di dalam kanvas Bokeh."""
    p.title = None
    p.background_fill_color = PALETTE["bg"]
    p.border_fill_color = PALETTE["bg"]
    p.outline_line_color = None
    p.min_border_top = 6
    p.min_border_bottom = 6
    p.min_border_left = 6
    p.min_border_right = 10
    p.xgrid.grid_line_color = PALETTE["grid"]
    p.ygrid.grid_line_color = PALETTE["grid"]
    p.xgrid.grid_line_dash = "dashed"
    p.ygrid.grid_line_dash = "dashed"
    p.axis.minor_tick_line_color = None
    p.axis.axis_line_color = PALETTE["slate_light"]
    p.axis.major_tick_line_color = PALETTE["slate_light"]
    p.axis.major_label_text_color = "#475569"
    p.axis.axis_label_text_color = "#334155"
    p.axis.major_label_text_font_size = "8.5pt"
    p.axis.axis_label_text_font_size = "8.5pt"
    p.toolbar.logo = None
    return p


def build_forecast_line_chart(payload: dict, selected_date: str | None = None, mode: str = "wf"):
    """Tengah Atas: Tren Aktual vs Prediksi Harian Bitcoin & Interval 90%."""
    records = payload["records"]
    train_tail = payload.get("train_tail", [])

    p = figure(
        x_axis_type="datetime",
        height=295,
        sizing_mode="stretch_width",
        tools="pan,wheel_zoom,box_zoom,reset,save",
        toolbar_location="above",
    )
    style_bi_figure(p)
    p.yaxis.formatter = NumeralTickFormatter(format="$0,0")
    p.yaxis.axis_label = "Harga Close (USD)"

    if records:
        t_start = pd.to_datetime(records[0]["date"])
        t_end = pd.to_datetime(records[-1]["date"]) + pd.Timedelta(days=1)
        p.add_layout(
            BoxAnnotation(
                left=t_start,
                right=t_end,
                fill_color="#F0FDFA",
                fill_alpha=0.55,
            )
        )
        p.add_layout(
            Span(
                location=t_start,
                dimension="height",
                line_color=PALETTE["slate_mid"],
                line_dash="dashed",
                line_width=1.3,
            )
        )

    if train_tail:
        tr_df = pd.DataFrame(train_tail)
        tr_df["dt"] = pd.to_datetime(tr_df["date"])
        if records:
            first_te = {
                "date": records[0]["date"],
                "close": records[0]["actual_close"],
                "dt": pd.to_datetime(records[0]["date"]),
            }
            tr_df = pd.concat([tr_df, pd.DataFrame([first_te])], ignore_index=True)
        tr_src = ColumnDataSource(tr_df)
        r_tr = p.line(
            "dt",
            "close",
            source=tr_src,
            line_width=2,
            color="#94A3B8",
            legend_label="Akhir Latih (Okt)",
        )
        p.add_tools(
            HoverTool(
                renderers=[r_tr],
                tooltips=[("Tanggal", "@date"), ("Close Latih", "@close{$0,0.00}")],
                mode="vline",
            )
        )

    te_df = pd.DataFrame(records)
    te_df["dt"] = pd.to_datetime(te_df["date"])
    pred_col = "wf_pred" if mode == "wf" else "st_pred"
    low_col = "wf_low90" if mode == "wf" else "st_low90"
    high_col = "wf_high90" if mode == "wf" else "st_high90"
    ape_col = "wf_ape" if mode == "wf" else "st_ape"

    te_df["pred_use"] = te_df[pred_col]
    te_df["low_use"] = te_df[low_col]
    te_df["high_use"] = te_df[high_col]
    te_df["ape_use"] = te_df[ape_col]
    te_src = ColumnDataSource(te_df)

    p.add_layout(
        Band(
            base="dt",
            lower="low_use",
            upper="high_use",
            source=te_src,
            fill_alpha=0.18,
            fill_color=PALETTE["teal"],
            line_color="#5EEAD4",
            line_alpha=0.55,
        )
    )

    r_act = p.line(
        "dt",
        "actual_close",
        source=te_src,
        line_width=2.5,
        color=PALETTE["teal"],
        legend_label="Aktual (Nov–Des)",
    )
    r_pred = p.line(
        "dt",
        "pred_use",
        source=te_src,
        line_width=2.1,
        line_dash="dashed",
        color=PALETTE["slate_dark"],
        legend_label="Prediksi Walk-Forward" if mode == "wf" else "Prediksi Statis",
    )

    p.add_tools(
        HoverTool(
            renderers=[r_act, r_pred],
            tooltips=[
                ("Tanggal", "@date"),
                ("Aktual", "@actual_close{$0,0.00}"),
                ("Prediksi", "@pred_use{$0,0.00}"),
                ("Interval 90%", "@low_use{$0,0} – @high_use{$0,0}"),
                ("Error APE", "@ape_use{0.00}%"),
            ],
            mode="vline",
        )
    )

    if selected_date:
        sel_rows = te_df[te_df["date"] == selected_date]
        if not sel_rows.empty:
            r0 = sel_rows.iloc[0]
            p.add_layout(
                Span(
                    location=r0["dt"],
                    dimension="height",
                    line_color=PALETTE["amber"],
                    line_width=1.8,
                    line_dash="dotted",
                )
            )
            sel_src = ColumnDataSource(
                {
                    "dt": [r0["dt"], r0["dt"]],
                    "val": [float(r0["actual_close"]), float(r0["pred_use"])],
                    "color": [PALETTE["teal"], PALETTE["slate_dark"]],
                }
            )
            p.scatter("dt", "val", source=sel_src, size=8, color="color", line_color="#FFFFFF", line_width=2)

    p.legend.location = "top_left"
    p.legend.click_policy = "hide"
    p.legend.background_fill_alpha = 0.90
    p.legend.border_line_color = PALETTE["grid"]
    p.legend.label_text_font_size = "8pt"
    p.legend.padding = 5
    p.legend.spacing = 2
    return p


def build_monthly_average_chart(payload: dict):
    """Kanan Atas: Rata-Rata Harga Bulanan (Latih Jan–Okt vs Uji Nov–Des)."""
    monthly = payload.get("monthly_summary", [])[::-1]
    months = [m["month"] for m in monthly]
    avgs = [m["avg_close"] for m in monthly]
    splits = [m["split"] for m in monthly]
    colors = ["#64748B" if s == "Data Latih" else PALETTE["teal"] for s in splits]
    txts = [f"${v:,.0f}" for v in avgs]

    src = ColumnDataSource(
        {
            "month": months,
            "avg": avgs,
            "split": splits,
            "color": colors,
            "txt": txts,
            "min_c": [m["min_close"] for m in monthly],
            "max_c": [m["max_close"] for m in monthly],
        }
    )

    max_x = max(avgs) * 1.28 if avgs else 120000
    p = figure(
        y_range=months,
        x_range=Range1d(0, max_x),
        height=295,
        sizing_mode="stretch_width",
        toolbar_location=None,
        tools="hover",
        tooltips=[
            ("Bulan", "@month"),
            ("Periode", "@split"),
            ("Rata-Rata", "@avg{$0,0.00}"),
            ("Rentang", "@min_c{$0,0} – @max_c{$0,0}"),
        ],
    )
    style_bi_figure(p)
    p.ygrid.grid_line_color = None
    p.xaxis.formatter = NumeralTickFormatter(format="$0,0")
    p.xaxis.major_label_text_font_size = "8pt"
    p.xaxis.axis_label = "Rata-Rata Close (USD)"

    p.hbar(y="month", right="avg", height=0.64, source=src, color="color")
    p.add_layout(
        LabelSet(
            x="avg",
            y="month",
            text="txt",
            x_offset=5,
            y_offset=-4,
            source=src,
            text_font_size="7.8pt",
            text_color="#334155",
        )
    )
    return p


def build_error_variance_chart(payload: dict, mode: str = "wf"):
    """Tengah Bawah: Variansi Error Harian (%)."""
    te_df = pd.DataFrame(payload["records"])
    te_df["dt"] = pd.to_datetime(te_df["date"])
    pred_col = "wf_pred" if mode == "wf" else "st_pred"
    ape_col = "wf_ape" if mode == "wf" else "st_ape"

    te_df["signed_err_pct"] = ((te_df[pred_col] - te_df["actual_close"]) / te_df["actual_close"]) * 100.0
    te_df["ape_val"] = te_df[ape_col]
    te_df["color"] = [
        PALETTE["teal"] if a <= 1.5 else (PALETTE["amber"] if a <= 3.0 else PALETTE["coral"])
        for a in te_df["ape_val"]
    ]
    te_df["verdict"] = [
        "Akurat (<=1.5%)" if a <= 1.5 else ("Cukup Dekat (1.5-3%)" if a <= 3.0 else "Meleset (>3%)")
        for a in te_df["ape_val"]
    ]

    src = ColumnDataSource(te_df)
    p = figure(
        x_axis_type="datetime",
        height=245,
        sizing_mode="stretch_width",
        tools="pan,wheel_zoom,reset,save,hover",
        toolbar_location="above",
        tooltips=[
            ("Tanggal", "@date"),
            ("Selisih", "@signed_err_pct{+0.00}%"),
            ("APE", "@ape_val{0.00}%"),
            ("Kategori", "@verdict"),
        ],
    )
    style_bi_figure(p)
    p.yaxis.axis_label = "Selisih Prediksi (%)"

    p.add_layout(Span(location=0, dimension="width", line_color="#64748B", line_width=1.1))
    p.add_layout(Span(location=3.0, dimension="width", line_color=PALETTE["coral"], line_dash="dotted", line_width=1))
    p.add_layout(Span(location=-3.0, dimension="width", line_color=PALETTE["coral"], line_dash="dotted", line_width=1))
    p.vbar(x="dt", top="signed_err_pct", width=15 * 3600 * 1000, source=src, color="color", alpha=0.92)
    return p


def build_verdict_donut_chart(payload: dict, mode: str = "wf"):
    """Kanan Bawah: Donut Chart bulat proporsional tanpa legenda bertumpuk di atas cincin."""
    ape_col = "wf_ape" if mode == "wf" else "st_ape"
    apes = [r[ape_col] for r in payload["records"]]
    total = max(len(apes), 1)

    c_akurat = sum(1 for a in apes if a <= 1.5)
    c_dekat = sum(1 for a in apes if 1.5 < a <= 3.0)
    c_meleset = sum(1 for a in apes if a > 3.0)

    data = pd.DataFrame(
        {
            "kategori": ["Akurat (≤1.5%)", "Cukup Dekat (1.5–3%)", "Meleset (>3%)"],
            "jumlah": [c_akurat, c_dekat, c_meleset],
            "color": [PALETTE["teal"], "#F59E0B", PALETTE["coral"]],
        }
    )
    data["pct"] = (data["jumlah"] / total) * 100.0
    data["angle"] = (data["jumlah"] / total) * 2 * pi

    p = figure(
        height=182,
        width=210,
        sizing_mode="fixed",
        match_aspect=True,
        toolbar_location=None,
        tools="hover",
        tooltips="@kategori: @jumlah hari (@pct{0.1f}%)",
        x_range=(-1.02, 1.02),
        y_range=(-1.02, 1.02),
    )
    style_bi_figure(p)
    p.min_border_top = 2
    p.min_border_bottom = 2
    p.axis.visible = False
    p.grid.grid_line_color = None

    p.annular_wedge(
        x=0,
        y=0,
        inner_radius=0.48,
        outer_radius=0.92,
        start_angle=cumsum("angle", include_zero=True),
        end_angle=cumsum("angle"),
        line_color="#FFFFFF",
        line_width=2.5,
        fill_color="color",
        source=ColumnDataSource(data),
    )
    return p


def build_classification_metrics_chart(payload: dict, mode: str = "wf"):
    """Seksi Evaluasi Kiri: Bar Chart Skor Precision, Recall, F1-Score & Accuracy."""
    cls_metrics = payload["classification"][mode]
    names = ["F1-Score", "Recall", "Precision", "Accuracy"]
    vals = [
        cls_metrics["f1_weighted"],
        cls_metrics["recall_weighted"],
        cls_metrics["precision_weighted"],
        cls_metrics["accuracy"],
    ]
    colors = [PALETTE["teal"], PALETTE["blue"], PALETTE["teal_dark"], PALETTE["slate_dark"]]

    src = ColumnDataSource(
        {
            "metric": names,
            "val": vals,
            "txt": [f"{v:.2f}%" for v in vals],
            "color": colors,
        }
    )

    p = figure(
        y_range=names,
        x_range=Range1d(0, 108),
        height=235,
        sizing_mode="stretch_width",
        toolbar_location=None,
        tools="hover",
        tooltips=[("Metrik", "@metric"), ("Skor", "@val{0.00}%")],
    )
    style_bi_figure(p)
    p.ygrid.grid_line_color = None
    p.xaxis.axis_label = "Skor (%)"

    p.hbar(y="metric", right="val", height=0.54, source=src, color="color")
    p.add_layout(
        LabelSet(
            x="val",
            y="metric",
            text="txt",
            x_offset=6,
            y_offset=-5,
            source=src,
            text_font_size="8.5pt",
            text_font_style="bold",
            text_color="#1E293B",
        )
    )
    return p


def build_confusion_matrix_chart(payload: dict, mode: str = "wf"):
    """Seksi Evaluasi Tengah: Heatmap Confusion Matrix Arah Pergerakan Harian."""
    cm = payload["classification"][mode]["confusion_matrix"]
    tn, fp = cm[0][0], cm[0][1]
    fn, tp = cm[1][0], cm[1][1]

    src = ColumnDataSource(
        {
            "pred": ["Prediksi Turun", "Prediksi Naik", "Prediksi Turun", "Prediksi Naik"],
            "actual": ["Aktual Turun", "Aktual Turun", "Aktual Naik", "Aktual Naik"],
            "count": [tn, fp, fn, tp],
            "label": [
                f"{tn} hari\n(True Negative)",
                f"{fp} hari\n(False Positive)",
                f"{fn} hari\n(False Negative)",
                f"{tp} hari\n(True Positive)",
            ],
            "bg": ["#CCFBF1", "#FFE4E6", "#FEF3C7", "#99F6E4"],
            "fg": ["#0F766E", "#9F1239", "#92400E", "#065F46"],
            "tag": ["True Negative", "False Positive", "False Negative", "True Positive"],
        }
    )

    p = figure(
        x_range=["Prediksi Turun", "Prediksi Naik"],
        y_range=["Aktual Naik", "Aktual Turun"],
        height=235,
        sizing_mode="stretch_width",
        toolbar_location=None,
        tools="hover",
        tooltips=[("Kondisi", "@tag"), ("Aktual", "@actual"), ("Prediksi", "@pred"), ("Jumlah", "@count hari")],
    )
    style_bi_figure(p)
    p.grid.grid_line_color = None

    p.rect(
        x="pred",
        y="actual",
        width=0.92,
        height=0.86,
        source=src,
        fill_color="bg",
        line_color="#CBD5E1",
        line_width=1.2,
    )
    p.text(
        x="pred",
        y="actual",
        text="label",
        source=src,
        text_align="center",
        text_baseline="middle",
        text_font_size="8.5pt",
        text_font_style="bold",
        text_color="fg",
    )
    return p


def render_dashboard_bokeh(payload: dict, selected_date: str | None = None, mode: str = "wf"):
    figs = {
        "forecast_line": build_forecast_line_chart(payload, selected_date=selected_date, mode=mode),
        "monthly_avg": build_monthly_average_chart(payload),
        "error_variance": build_error_variance_chart(payload, mode=mode),
        "verdict_donut": build_verdict_donut_chart(payload, mode=mode),
        "cls_metrics": build_classification_metrics_chart(payload, mode=mode),
        "confusion_matrix": build_confusion_matrix_chart(payload, mode=mode),
    }
    script, divs = components(figs)
    return script, divs
