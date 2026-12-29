# forecasting_kelompok7

Dashboard statis interaktif **Bitcoin Daily Forecasting (ARIMA & SARIMA)** berbasis HTML, CSS, JavaScript, dan Chart.js yang siap langsung dibuka melalui **GitHub Pages**:

**Live URL:**  
`https://rifdaarifahashari.github.io/forecasting_kelompok7/`

---

## Ringkasan Metodologi & Data
- **Sumber Data**: Kaggle [`mczielinski/bitcoin-historical-data`](https://www.kaggle.com/datasets/mczielinski/bitcoin-historical-data) (diagregasi ke harian UTC, frekuensi `D`).
- **Rentang Dataset**: `1 Januari 2020` s/d `31 Desember 2025` (`2.192 hari`).
- **Variabel Utama**: Harga penutupan harian (*Closing Price*).
- **Pembagian Data (*Chronological Time Series Split*)**:
  - **Training**: `1 Januari 2020 – 31 Oktober 2024` (`1.766 hari` / `80,6%`)
  - **Testing**: `1 November 2024 – 31 Desember 2025` (`426 hari` / `19,4%`)
- **Algoritma**: **ARIMA** & **SARIMA** menggunakan library Python `statsmodels` melalui tahapan:
  1. Exploratory Data Analysis (EDA) & pembersihan data (urutan tanggal, duplikasi, missing values, frekuensi harian)
  2. Uji stasioneritas **Augmented Dickey-Fuller (ADF)** & penentuan orde differencing (`d=1`)
  3. Identifikasi orde `p`, `q` dari grafik **ACF & PACF**
  4. Evaluasi pola musiman mingguan (`s=7`)
  5. Seleksi kandidat parameter berbasis **AIC & BIC**
  6. Training hanya pada data latih & evaluasi pada data uji (**Rolling 1-Step-Ahead** & **Static Multi-Step**)
  7. Perbandingan **MAE, RMSE, MAPE**, dan diagnostik residual **Ljung-Box**

### Hasil Utama (Data Uji Nov 2024 – Des 2025, 426 hari)
| Model | Skema | MAE ($) | RMSE ($) | MAPE (%) |
| --- | --- | ---: | ---: | ---: |
| **SARIMA(1,1,0)(0,1,1,7)** *(Terbaik)* | Rolling 1-Step | $1,601.59 | $2,195.30 | **1.63%** |
| ARIMA(1,1,0) | Rolling 1-Step | $1,606.63 | $2,201.19 | 1.64% |
| Naive Baseline (H-1) | Rolling 1-Step | $1,607.21 | $2,201.83 | 1.64% |
| **SARIMA(1,1,0)(0,1,1,7)** *(Terbaik)* | Static Multi-Step | $21,864.26 | $24,464.26 | **20.86%** |
| ARIMA(1,1,0) | Static Multi-Step | $30,027.58 | $32,269.11 | 28.90% |
| Naive Baseline (H-1) | Static Multi-Step | $30,134.56 | $32,370.98 | 29.01% |

---

## Struktur Repositori
```text
├── .github/
│   ├── scripts/
│   │   └── update_data.py        # Pipeline preprocessing, ARIMA/SARIMA, evaluasi & proyeksi
│   └── workflows/
│       └── update_data.yml       # Workflow GitHub Actions
├── index.html                    # Halaman utama (root GitHub Pages)
├── css/
│   └── style.css                 # Desain dashboard (navy / teal / orange)
├── js/
│   └── app.js                    # Logika navigasi, grafik Chart.js & integrasi JSON/CSV
├── data/
│   ├── btc_daily.csv             # Data historis harian bersih (2020-01-01 s/d 2025-12-31)
│   ├── test_results.csv          # Hasil evaluasi uji Nov 2024 – Des 2025 (ARIMA vs SARIMA)
│   ├── forecast.csv              # Proyeksi 2026–2030 menggunakan model terbaik
│   └── model_summary.json        # Hasil ADF, ACF/PACF, AIC/BIC, parameter & metrik evaluasi
└── README.md
```

---

## Cara Menjalankan di Lokal
1. Jalankan ulang pipeline pemodelan ARIMA/SARIMA (opsional jika ingin regenerasi data):
   ```bash
   pip install pandas numpy statsmodels kagglehub
   python .github/scripts/update_data.py
   ```
2. Jalankan server lokal statis di folder root proyek:
   ```bash
   python -m http.server 8000
   ```
3. Buka browser di `http://127.0.0.1:8000`.
