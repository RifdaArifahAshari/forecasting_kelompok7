# forecasting_kelompok7

Dashboard statis interaktif **Bitcoin Daily Forecasting** berbasis HTML, CSS, JavaScript, dan Chart.js yang siap langsung dibuka melalui **GitHub Pages**:

**Live URL (setelah GitHub Pages diaktifkan):**  
`https://rifdaarifahashari.github.io/forecasting_kelompok7/`

---

## Fitur Utama (3 Menu)
1. **Dashboard Utama (Overview)**: Ringkasan KPI terbaru, MAPE/RMSE/R², F1-Score arah Naik/Turun, grafik tren historis vs prediksi, rata-rata bulanan 2025, dan komposisi ketepatan.
2. **Prediksi Tanggal (Interactive Forecast)**:
   - Pilih tanggal spesifik atau rentang masa depan (7 hari hingga 5 tahun ke depan).
   - **Jika tanggal sudah berlalu**: menampilkan perbandingan **Harga Prediksi vs Harga Aktual (Fakta)** lengkap dengan selisih `$`, `%`, dan status ketepatan.
   - **Jika tanggal belum terlewat**: menampilkan **Proyeksi Harga** lengkap dengan perbandingan terhadap penutupan terakhir, tren 30 hari sebelumnya, dan rentang ketidakpastian (Interval 90%).
3. **Evaluasi Model**: Detail metrik regresi (MAE, RMSE, MAPE, R²) dan klasifikasi arah (Accuracy, Precision, Recall, F1-Score, Confusion Matrix), grafik error harian, tabel lengkap uji Nov–Des 2025, serta tombol unduh CSV.

---

## Struktur Repositori
```text
├── .github/
│   ├── scripts/
│   │   └── update_data.py        # Script pembaruan data & proyeksi otomatis
│   └── workflows/
│       └── update_data.yml       # Jadwal auto-update harian GitHub Actions
├── index.html                    # Halaman utama (root GitHub Pages)
├── css/
│   └── style.css                 # Stylesheet clean & responsif
├── js/
│   └── app.js                    # Logika navigasi, kalkulasi metrik & Chart.js
├── data/
│   ├── btc_daily.csv             # Data historis harian Kaggle (2016 s.d. terbaru)
│   ├── test_2025.csv             # Hasil evaluasi uji Nov–Des 2025
│   └── forecast.csv              # Validasi 2026 & proyeksi hingga 5 tahun ke depan
└── README.md
```

---

## Panduan Aktivasi GitHub Pages & Auto-Update Data
1. **Mengaktifkan GitHub Pages**:
   - Buka repositori di GitHub → klik tab **Settings** → pilih menu **Pages**.
   - Pada bagian **Build and deployment → Source**, pilih **Deploy from a branch**.
   - Pilih branch **`main`** dan folder **`/ (root)`**, lalu klik **Save**.
   - Tunggu 1–2 menit, lalu buka `https://rifdaarifahashari.github.io/forecasting_kelompok7/`.
2. **Mengaktifkan Auto-Update Data (GitHub Actions)**:
   - Buka tab **Settings** → **Actions** → **General**.
   - Pada bagian **Workflow permissions**, pilih **Read and write permissions** lalu klik **Save**.
   - Workflow `.github/workflows/update_data.yml` akan memperbarui file di `data/` secara otomatis setiap hari pukul 01:00 UTC, atau dapat dijalankan manual kapan saja lewat tab **Actions → Update Bitcoin Data & Forecast → Run workflow**.
