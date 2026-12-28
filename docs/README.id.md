<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · Bahasa Indonesia · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Beri agen coding Anda sebuah tugas. Terima kembali beserta buktinya.**

CinderTrack menjalankan Claude Code, Codex, dan agen coding lain di komputer Anda sendiri, lalu menyatukannya dalam satu aplikasi: di browser, di desktop, dan di ponsel. Ia memakai agen dan paket langganan yang sudah Anda punya. Gratis, open source, dan tidak meminta akun.

> [!IMPORTANT]
> ### Aplikasi ini seluruhnya hasil vibe coding
> Agen AI yang menulis kodenya, manusia yang memberi tahu apa yang harus dibuat. Wajar kalau masih ada yang kasar. Kalau ada yang rusak, terlihat aneh, atau kurang, **[silakan buat issue](https://github.com/emberlinelabs/cindertrack/issues)**, sekecil apa pun.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="CinderTrack di komputer dan ponsel. Di komputer, sebuah tugas sudah siap: 3 tes lulus, tidak ada kesalahan ditemukan, belum dicoba di aplikasi yang berjalan, dan ada tombol untuk commit dan push. Di ponsel, agen bertanya gambar mana dari tiga gambar yang harus dipakai.">
</picture>

[**Mulai dalam dua menit**](#mulai) · [Panduan](guide/README.md) · [Yang perlu diketahui dulu](#yang-perlu-diketahui-dulu)

## Apa yang berbeda di sini

### "Selesai" perlu bukti

Agen tidak bisa begitu saja bilang sudah selesai. Ia menyebut sebuah perintah, misalnya tes Anda atau sebuah pengukuran, dan **CinderTrack sendiri yang menjalankan perintah itu**. Anda melihat apa yang lulus, siapa yang meninjau, dan apa yang belum diperiksa siapa pun. Kalau setelah itu ada file yang berubah, buktinya tidak berlaku lagi dan agen kembali bekerja.

### Hasil kerja semalam masuk dengan sekali tekan

Biarkan beberapa agen bekerja bersamaan, masing-masing di foldernya sendiri. Saat semuanya siap, sekali tekan memasukkan semuanya ke `main`, satu demi satu, masing-masing diuji di atas yang sebelumnya. Yang gagal hanya menghentikan dirinya sendiri. Agen hanya dipanggil kalau ada konflik atau tes yang gagal; selain itu tidak ada token yang terpakai.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Semua tugas dari semua proyek. Tiga di antaranya siap, dan satu tombol memasukkan ketiganya: satu demi satu, masing-masing diuji di atas yang sebelumnya.">
</picture>

### Satu pagar, bukan seratus pertanyaan

Bosan terus menekan "ya"? Biarkan agen bekerja **Di dalam pagar**. Di macOS dan Linux, sistem Anda sendiri yang membuatnya hanya bisa menulis di foldernya dan menjauhkannya dari kunci Anda, jadi ia tidak perlu bertanya. Jaringan tetap terbuka.

### Batas atas untuk paket Anda

Beri sebuah tugas jatah dari kuota mingguan, misalnya 5%. Begitu habis, agen berhenti dan bertanya kepada Anda, dan sisa minggu itu tetap milik Anda. Sejauh ini fitur ini berlaku untuk Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Di kiri, pilihan tentang apa yang boleh dilakukan agen sendiri, diatur ke Di dalam pagar. Di kanan, tugas yang sudah memakai batasnya sebesar 5% dari seminggu dan bertanya apakah boleh memakai lebih banyak.">
</picture>

### Tutup aplikasinya, agen tetap bekerja

Setiap chat punya prosesnya sendiri. Tutup jendelanya, perbarui CinderTrack, atau biarkan ia crash: agen menyelesaikan gilirannya, dan semua yang dikerjakannya ada saat Anda kembali.

### Cukup dengan ponsel

Ikuti pekerjaannya, jawab pertanyaan, pilih gambar, izinkan perintah, masukkan tugas. Ponsel menghubungi komputer Anda lewat [Tailscale](https://tailscale.com), jaringan pribadi milik Anda, tanpa server kami di antaranya. Tidak mau memasang apa pun? Di rumah, cukup lewat Wi-Fi yang sama.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Tiga ponsel: daftar chat dengan yang menunggu keputusan di paling atas, sebuah tugas dengan bukti dan tombol untuk memasukkannya, dan sebuah pertanyaan dengan gambar untuk dipilih.">
</picture>

### Tampilannya sesuai selera Anda

15 tema warna, 8 gaya, 3 tata letak, terang dan gelap, dalam 16 bahasa.

<img src="pictures/looks.webp" alt="Satu jendela dalam delapan garis miring, masing-masing dengan tema warna berbeda, gelap di kiri dan terang di kanan.">

Dan yang memang Anda harapkan: perubahan, commit, dan pull request di samping chat, agen yang menyerahkan pekerjaan ke agen dari pembuat lain, jadwal, komputer lain lewat SSH, aplikasi lengkap untuk terminal, dan API. Agen bahkan bisa membuatkan tabel, grafik, atau halaman kecil di dalam aplikasi.

## Mulai

Anda perlu [Node](https://nodejs.org) 24 atau lebih baru, Git 2.40 atau lebih baru, dan satu agen coding yang sudah terpasang dan sudah masuk ke akunnya.

```sh
npx cindertrack start --open
```

npm bertanya sekali apakah boleh mengunduh CinderTrack. Lalu browser terbuka dan Anda langsung masuk. Pilih folder proyek, tulis apa yang Anda inginkan, lalu tekan Enter. Untuk sebuah tugas, tekan dulu tanda plus di kotak pesan dan pilih **Jadikan tugas**.

Aplikasi berjalan sampai Anda menekan Ctrl+C. Untuk memakainya dari ponsel, buka **Pengaturan**, **Perangkat dan pengguna**, lalu tekan **Buka untuk ponsel**.

Baru di sini? [Get started](guide/start.md) (dalam bahasa Inggris) memandu Anda di hari pertama.

## Yang perlu diketahui dulu

- **Agen bekerja dengan hak akses Anda.** Tanpa pagar, agen bisa melakukan apa pun yang bisa Anda lakukan di komputer Anda. Karena itu chat baru bertanya sebelum bertindak. [SECURITY.md](../SECURITY.md) menjelaskan apa yang terlindungi dan apa yang tidak.
- **Masih muda, dan sejauh ini baru dipakai di macOS.** Di Linux baru tesnya yang dijalankan. Belum ada yang mencoba Windows atau iPhone sungguhan, baru browser seukuran itu.
- **Aplikasi desktop belum ditandatangani**, dan belum ada unduhan: [buat sendiri](../CONTRIBUTING.md#build-it).

## Agen yang bisa dipakai

**Claude Code, Codex, Pi, OpenCode, Antigravity, dan DSH** sudah dicoba. Cursor, Gemini CLI, GitHub Copilot, Goose, Amp, Aider, dan lainnya ditambahkan berdasarkan dokumentasi pembuatnya, dan aplikasi memberi tahu hal itu sebelum Anda menjalankannya. Agen Anda sendiri juga bisa [ditambahkan](../adapters/README.md), sering kali cukup dengan satu file.

## Bacaan selanjutnya

Halaman-halaman ini berbahasa Inggris.

| Anda ingin | Baca |
|---|---|
| Belajar cara melakukan sesuatu | [Panduan](guide/README.md), satu halaman pendek untuk tiap hal |
| Tahu persis cara kerjanya, seberapa cepat, dan cara memperbarui atau menghapusnya | [CinderTrack secara rinci](details.md) |
| Tahu apa yang terlindungi dan apa yang keluar dari komputer Anda | [SECURITY.md](../SECURITY.md) |
| Memakainya di terminal atau dari skrip | [Di terminal](terminal.md), [API](api.md) |
| Melaporkan bug | [Kalau ada yang salah](guide/troubles.md) |
| Mengubah kodenya | [CONTRIBUTING.md](../CONTRIBUTING.md), [CHANGELOG.md](../CHANGELOG.md) |

CinderTrack tidak punya server dan tidak mengumpulkan data penggunaan. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
