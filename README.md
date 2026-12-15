# forecasting_kelompok7

[![Open In Colab](https://colab.research.google.com/assets/colab-badge.svg)](https://colab.research.google.com/github/RifdaArifahAshari/forecasting_kelompok7/blob/main/bitcoin_forecasting_2025.ipynb)

Proyek **Bitcoin Daily Forecasting Dashboard** menggunakan dataset publik Kaggle ([`mczielinski/bitcoin-historical-data`](https://www.kaggle.com/datasets/mczielinski/bitcoin-historical-data)).

- **Data Latih (*Training*)**: Januari – Oktober 2025 (`304 hari`)
- **Data Uji (*Testing*)**: November – Desember 2025 (`61 hari`) + Proyeksi `t+1`
- **Metode**: *Walk-Forward Ensemble Forecasting* (`StandardScaler + Ridge` & `XGBoost`)
- **Evaluasi**:
  - Metrik Regresi Harga: **MAE ($), RMSE ($), MAPE (%), R² Score**, dan Cakupan Interval 90%
  - Metrik Klasifikasi Arah Harian (*Naik vs Turun*): **Accuracy, Precision, Recall, F1-Score**, dan **Confusion Matrix**
- **Visualisasi & Web**: **Bokeh** & **Flask**

## Struktur File
```text
├── bitcoin_forecasting_2025.ipynb   # Notebook lengkap per-cell (siap Run All di Google Colab)
├── app.py                           # Server web Flask
├── charts.py                        # Komponen grafik interaktif Bokeh
├── templates/
│   └── index.html                   # Template HTML dashboard
├── static/
│   └── style.css                    # Stylesheet dashboard
├── data/
│   ├── btc_daily_2025_clean.csv     # Data harian 2025 hasil preprocessing
│   ├── test_predictions_nov_dec_2025.csv
│   └── dashboard_payload.json       # Ringkasan evaluasi & prediksi untuk Flask
├── Procfile                         # Konfigurasi deploy cloud (Render / Railway)
└── requirements.txt                 # Daftar pustaka Python
```

## Cara Menjalankan Dashboard Flask di Lokal
```bash
pip install -r requirements.txt
python app.py
```
Buka browser di `http://127.0.0.1:5000`.
