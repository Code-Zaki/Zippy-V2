# Zippy — Media Downloader

Website downloader dengan **dual scraper** (2 server scraper per platform) dan **mirror server**.
Tanpa dependensi npm — cukup Node.js ≥ 20.

```bash
cp .env.example .env   # lalu export variabelnya, atau set di hosting
ZIPPY_SECRET=rahasia-panjang node server.js      # http://localhost:3000
ZIPPY_DEMO=1 node server.js                      # mode demo offline (lihat di bawah)
npm test
```

## Cara kerja
**Dual scraper** — `providers/*.js`: tiap platform punya Server 1 dan Server 2.
`lib/engine.js` mencoba Server 1, jika gagal otomatis pindah ke Server 2. Pengguna juga bisa
memaksa Server 1/2. Server yang gagal beruntun masuk *circuit breaker* (dilewati 60 dtk); hasil di-cache 5 menit.

| Platform | Server 1 | Server 2 |
|---|---|---|
| TikTok | tikdownloader.io | tiktokio.com |
| Instagram | FastDL | embed langsung |
| YouTube | ytmp3.gg (convert1s) | ytmp3 worker |
| X / Twitter | FxTwitter API | VxTwitter API |
| Facebook | parse halaman HD/SD | Open Graph (bot) |
| Pinterest | parse halaman pin | PinResource API |
| Reddit | JSON publik | RapidSave |
| Threads, web lain, link file langsung | Open Graph | pindai halaman |
| Bilibili | API publik | – |

**Mirror server** — jalankan instance Zippy lain dengan `ZIPPY_SECRET` yang sama, lalu isi `MIRRORS=` atau
tambahkan lewat Pengaturan. Jika server utama gagal/diblokir, frontend otomatis mencoba mirror untuk analisis
**dan** unduhan (token unduhan valid di semua mirror). Selain itu sebagian scraper menandai tautan cadangan (`Mirror`).

**Keamanan** — proxy unduhan hanya menerima token bertanda tangan HMAC buatan server sendiri (bukan open proxy),
memblokir IP privat/metadata (termasuk saat DNS lookup), rate limit per IP, CSP ketat.

## Menambah platform
Buat `providers/xxx.js` yang mengekspor array `[{id, name, run(url,{http,config})}]` (return `{title, author, thumbnail, items:[{kind,label,quality,ext,url,mirror?,headers?}]}`), lalu daftarkan di `providers/index.js` dan `lib/platforms.js`.

## Catatan penting
- Scraper bergantung pada situs/API pihak ketiga yang bisa berubah kapan saja. Saat pengembangan, sandbox **tanpa internet**,
  jadi parser diuji dengan fixture dan alur UI diuji dengan mode demo — **belum diuji ke layanan asli**. Cek tiap platform setelah deploy; `/api/status` menunjukkan server yang sedang di-breaker.
- Unduh hanya konten yang kamu berhak simpan dan patuhi ketentuan platform asal.
- Terinspirasi struktur aplikasi "Mori" (GPL-3.0); kode di sini ditulis ulang. Jika kamu memakai potongan kode Mori, ikuti lisensinya.
