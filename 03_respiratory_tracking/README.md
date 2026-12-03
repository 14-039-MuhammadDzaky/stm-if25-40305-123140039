# Tugas 3: Respiratory Tracking dari Gerak Bahu (IF25-40305)

Aplikasi web *webcam live* untuk melacak gerak naik-turun bahu saat bernapas, mengonversinya menjadi sinyal respirasi $y(t)$, melakukan *preprocessing* sinyal, dan mengestimasi laju napas (*breaths per minute* / BPM) secara *real-time*.

- **URL Aplikasi (Live):** https://14-039-muhammaddzaky.github.io/stm-if25-40305-123140039/
- **Video Demo (1–3 menit):** [Google Drive — Demo Respiratory Tracking](https://drive.google.com/file/d/1LSO1fc7VDOuleJT3y7vMluWOp7c7pByx/view?usp=sharing)
- **Privasi:** Seluruh pemrosesan frame kamera berjalan **100% lokal di browser** (client-side). Tidak ada video atau gambar yang disimpan maupun diunggah ke server.

---

## 1. Cara Pakai Aplikasi

1. Buka URL aplikasi melalui browser modern (Chrome/Edge/Firefox) dan berikan izin akses **Webcam**.
2. Duduk tegak dengan jarak **50–80 cm** dari kamera, pastikan **kedua bahu terlihat jelas** dengan pencahayaan cukup, dan kurangi gerakan badan berlebih.
3. Klik **Mulai Kamera**.
4. Pilih metode pelacakan melalui tombol toggle di atas video:
   - **Metode A · Klasik (Optical Flow):** Sesuaikan posisi kotak ROI hijau/biru pada bahu kiri & kanan dengan mengklik dan menggesernya jika perlu.
   - **Metode B · Pose (MediaPipe):** Model otomatis melacak landmark bahu `11` (kiri) dan `12` (kanan).
5. Tunggu **12 detik** hingga buffer awal terkumpul, lalu amati grafik sinyal napas (*Raw* vs *Terfilter*), spektrum FFT, dan angka **Laju Napas (napas/menit)**.
6. Gunakan tombol **Timer Uji 60s**, **Export CSV**, atau **Simpan Grafik** untuk keperluan evaluasi dan dokumentasi.

---

## 2. Rancangan Pipeline
Metode A :
1. Resize frame ke ukuran 320x240
2. Grayscale
3. Gaussian Blur 3x3
4. CLAHE
5. Shi-Tomasi untuk mencari titik di ROI Bahu
6. Pyramidal Lucas-Kanade untuk melacak titik
7. Median dy per ROI -> -dy kumulatif

Metode B:
1. MediaPipe PoseLandmarker (Landmark 11 & 12: Bahu)
2. Rata-rata y_11 & y_12
3. Normalisasi terhadap lebar bahu |P11 - P12|

### Alasan Setiap Pilihan Langkah & Dampak Jika Dibuang

| Tahap   | Alasan Pemilihan | Dampak Jika Langkah Dibuang |
| :--- | :--- | :--- |
 Resize `320x240`, Grayscale, Gaussian Blur `3x3`, CLAHE | Mengurangi beban komputasi, menekan noise sensor, dan menjaga tepi bahu tetap kontras di cahaya redup. | Optical flow lambat, titik tidak terdeteksi akibat noise kamera, dan tracking mudah putus saat cahaya redup. |
 Shi-Tomasi + Pyramidal Lucas-Kanade  | Melacak hingga 20 titik per ROI dan mengambil median  tahan terhadap *outlier*. | Jika hanya 1 titik, noise kecil langsung merusak seluruh sinyal napas. |
 MediaPipe Pose Landmark `11` & `12` + normalisasi lebar bahu | Stabil terhadap gerakan kecil ; normalisasi lebar bahu terhadap jarak duduk. | Amplitudo sinyal membesar/mengecil drastis saat pengguna maju/mundur dari kamera. 
 Zero-phase (`filtfilt`) Butterworth orde-2 | Rentang napas manusia normal–cepat berada di `6–42 BPM`. | Noise frekuensi tinggi dan drift lambat ikut terhitung sebagai puncak napas palsu. |
 Moving average `0.25s` | Menghaluskan gelombang kecil di sekitar puncak gelombang agar deteksi puncak tidak ganda. | Satu tarikan napas bisa terdeteksi sebagai 2 puncak berdekatan. |
| Estimasi Laju | FFT sangat tahan terhadap noise acak pada jendela 15–30 detik | Tanpa jendela geser 15–30s dan FFT, resolusi BPM terlalu kasar. |

---

## 3. Parameter Penting

| Parameter | Nilai | Keterangan |
| :--- | :--- | :--- |
| Resolusi Optical Flow | `320 × 240 px` | Ukuran frame untuk Metode A (2 level piramida). |
| Max Shi-Tomasi Points | `20 titik / ROI` | Re-deteksi otomatis jika titik aktif `< 6`. |
| Resampling Rate (`fs`) | `20 Hz` | Grid waktu seragam untuk DSP dan FFT. |
| Sliding Window | `30 detik` (`minReady = 12 detik`) | Jendela analisis sinyal napas. |
| Band-Pass Cutoff | `0.1 Hz – 0.7 Hz` (`6 – 42 BPM`) | Rentang frekuensi napas yang diizinkan. |
| Ukuran FFT | `2048` (Hann Window) | Resolusi frekuensi `~0.0098 Hz` (`~0.59 BPM`). |
| Jarak Minimum Puncak | `1.4 detik` | Batas atas deteksi puncak (`~42.8 BPM`). |

---

## 4. Uji Mandiri & Perbandingan Metode

### A. Tabel Uji Mandiri 1 Menit (Manual vs Live App — Metode A & B)

| Kondisi Napas | Metode | Hitungan Manual (1 Menit) | Estimasi App (BPM) | Selisih (BPM) | Catatan |
| :--- | :--- | :---: | :---: | :---: | :--- |
| Napas Pelan | A · Klasik | 18 | 20 | 2 | - |
| Napas Pelan | B · Pose | 17 | 14 | 3 | - |
| Napas Normal | A · Klasik | 25 | 23 | 2 | - |
| Napas Normal | B · Pose | 24 | 20 | 4 | - |
| Napas Cepat | A · Klasik | 27 | 27 | 0 | - |
| Napas Cepat | B · Pose | 26 | 22 | 3 | - |

---

Metode A Klasik terbukti lebih unggul dan akurat dibandingkan Metode B Pose dengan selisih estimasi yang sangat kecil 0–2 BPM, rata-rata 1,33 BPM, bahkan tepat 27 BPM saat napas cepat, sedangkan Metode B cenderung menghasilkan estimasi lebih rendah 3–4 BPM lebih kecil dari hitungan manual setelah koreksi baris napas cepat. Hal ini karena gerak naik turun bahu saat bernapas dideteksi dengan titik kecil sehingga lebih sensitif ditangkap pelacakan klasik daripada landmark pose yang cenderung lebih kasar.

Keunggulan ini diperkuat oleh alur preprocessing terbaik yakni menghapus drift pergeseran badan, penghalusan/penggabungan sinyal untuk meredam noise dan mencegah puncak palsu, serta filter band-pass pada jendela geser 15–30 detik yang menyaring gangguan di luar frekuensi napas dan menghasilkan puncak gelombang yang lebih bersih, meskipun akurasinya tetap perlu divalidasi lebih lanjut terhadap variasi pencahayaan, kamera, dan gerakan tubuh saat pengujian langsung maupun crosscheck


## 5. Pembagian Peran & Penggunaan AI

- **Rancangan Arsitektur Pipeline (Mandiri):** Penentuan ROI bahu (kiri & kanan), konversi pergeseran vertikal ke sinyal $y(t)$ dengan normalisasi lebar bahu, urutan preprocessing (*resampling 20 Hz → detrending → band-pass 0.1–0.7 Hz → moving average*), serta pemilihan metode estimasi FFT & Peak IBI.
- **Implementasi Kode (Dibantu AI):** Penulisan antarmuka web (`HTML/CSS/JS`), integrasi `getUserMedia` dan MediaPipe `PoseLandmarker`, implementasi Lucas-Kanade Optical Flow & filter DSP pada Canvas/TypedArray, serta pembuatan unit test.

