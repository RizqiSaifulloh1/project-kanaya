# Klinik Sehat — Sistem Antrean Klinik Modern

Aplikasi antrean klinik kesehatan lengkap dengan antarmuka **Frontend (React 19 + TypeScript + Tailwind CSS v4)** dan **Backend (Express.js + Supabase PostgreSQL)** dengan dukungan **Realtime WebSocket, Audio Announcer (Bel Ding-Dong & Suara Panggilan), serta QR Code**.

---

## 🚀 Fitur Utama

1. **Multi-Role Terintegrasi**:
   - **Pasien**: Pendaftaran online / walk-in, tiket antrean digital dengan **QR Code**, estimasi waktu tunggu, dan jalur prioritas (lansia/hamil/disabilitas).
   - **Petugas Loket**: Dashboard pendaftaran walk-in, deteksi data NIK/HP tidak valid, serta modal koreksi dan penerbitan tiket di tempat.
   - **Dokter**: Dashboard multi-poli untuk Poli Umum (A · R. 101), Poli Gigi (B · R. 102), dan Poli Anak (C · R. 103), termasuk pemanggilan, penyelesaian, dan melewati antrean.
   - **Layar TV Publik**: Layar panggilan antrean (*digital signage*), panggilan nomor berikutnya berdasarkan prioritas, dan **pengumuman suara otomatis (Bel Ding-Dong + Text-to-Speech Bahasa Indonesia)**.
2. **Backend Express.js (`server/`)**:
   - REST API lengkap (`/api/queues/register`, `/api/queues/call-next`, `/api/queues/:id/validate`).
   - Dual-Mode: Otomatis tersambung ke **Supabase (PostgreSQL)** jika kredensial diisi, atau menggunakan *In-Memory Mode* saat pengujian lokal tanpa internet.
3. **Supabase Realtime**:
   - Skema database relasional lengkap (`schema.sql`).
   - Sinkronisasi instan antar perangkat (HP pasien, komputer loket, dan TV monitor ruang tunggu).

---

## 🛠️ Langkah Menjalankan Project

### 1. Persiapan Database Supabase

1. Buka [Supabase Dashboard](https://supabase.com/) dan buat proyek baru (gratis).
2. Masuk ke menu **SQL Editor** &rarr; **New Query**.
3. Buka file [`server/schema.sql`](server/schema.sql), salin seluruh isinya, lalu klik **Run**.
4. Masuk ke menu **Project Settings** &rarr; **API**, lalu salin:
   - **Project URL**
   - **anon / public key**
5. Tempelkan kredensial tersebut ke:
   - File [`server/.env`](server/.env):
     ```env
     PORT=5000
     SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
     SUPABASE_KEY=eyJh...
     ```
   - File [`.env`](.env) pada folder utama:
     ```env
     VITE_API_URL=http://localhost:5000/api
     VITE_SUPABASE_URL=https://xxxxxxxxxxxx.supabase.co
     VITE_SUPABASE_ANON_KEY=eyJh...
     ```

*(Catatan: Jika belum mengisi Supabase, server Express tetap bisa dijalankan dan akan otomatis beralih ke Mode Memory/Lokal).*

Untuk deployment lintas origin, set `CLIENT_ORIGINS` di `server/.env` ke daftar origin frontend yang diizinkan, dipisahkan koma (contoh: `CLIENT_ORIGINS=https://antrean.example.id`). Development `localhost` dan `127.0.0.1` tetap diizinkan.

API antrean yang mengubah data memerlukan sesi login dan peran yang sesuai. Layar publik menggunakan `GET /api/queues/public`, yang tidak menyertakan nama, NIK, atau nomor telepon; data antrean lengkap hanya tersedia bagi staf dan dokter, sementara pasien hanya dapat melihat data pribadi miliknya.

Dalam **Memory Mode**, antrean dimulai kosong dan nomor berikutnya adalah A-001, B-001, dan C-001. Memanggil pasien dari satu poli hanya memajukan antrean poli tersebut; monitor diperbarui otomatis.

---

### Menjalankan aplikasi

Jalankan satu perintah dari folder project:

```powershell
npm run dev
```

Perintah ini menjalankan backend Express di port 5000 dan frontend Vite di port 8443. Buka URL yang ditampilkan Vite di terminal; jika port frontend sedang terpakai, Vite memilih port berikutnya. Untuk menjalankan backend saja, gunakan `npm run server`.

---

## 📁 Struktur Folder

```text
├── server/                     # Backend Express.js
│   ├── src/
│   │   ├── routes/queues.ts    # REST API endpoints antrean
│   │   ├── supabase.ts         # Koneksi Supabase client
│   │   └── index.ts            # Server entrypoint & CORS
│   ├── schema.sql              # Skrip DDL database Supabase
│   ├── .env                    # Kredensial server & Supabase
│   └── package.json
│
├── src/                        # Frontend React + TypeScript
│   ├── components/ui/          # Komponen UI modular (Card, Btn, Badge, Field, Logo, Shell, Pipeline)
│   ├── services/api.ts         # Service pemanggil API Express & Supabase Realtime
│   ├── types/queue.ts          # Type definition & helper validasi NIK/HP
│   ├── utils/audio.ts          # Synthesizer Bel Ding-Dong & Text-to-Speech (TTS)
│   ├── views/                  # Halaman aplikasi per role:
│   │   ├── Login.tsx           # Layar pemilihan role & autentikasi
│   │   ├── PatientView.tsx     # Alur pendaftaran pasien & tiket QR Code
│   │   ├── StaffView.tsx       # Manajemen loket walk-in & koreksi data
│   │   └── SystemMonitor.tsx   # Layar TV publik & kontrol pemanggilan antrean
│   ├── App.tsx                 # Root application state & router
│   ├── index.css               # Tailwind CSS v4 design tokens
│   └── main.tsx
└── README.md
```

---

## 🧪 Perintah Pengujian

| Perintah | Deskripsi |
| :--- | :--- |
| `npm run dev` | Menjalankan frontend Vite dan backend Express |
| `npm run server` | Menjalankan backend Express di port 5000 |
| `npx tsc --noEmit` | Memeriksa tipe data TypeScript frontend |
| `npm run build` | Membuat build produksi frontend ke folder `dist` |
