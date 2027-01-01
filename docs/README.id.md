<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · Bahasa Indonesia · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**Jaga semua agen coding Anda tetap di jalurnya.** Beri mereka sebuah tugas. Terima kembali beserta buktinya.

CinderTrack menjalankan Claude Code, Codex, dan agen coding lain di komputer Anda sendiri, lalu menyatukannya dalam satu aplikasi: di browser, di desktop, dan di ponsel. Ia memakai agen dan paket langganan yang sudah Anda punya. Gratis, open source, dan tidak meminta akun.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[Ini dan 16 lainnya](#agen-yang-bisa-dipakai)

> [!IMPORTANT]
> ### Aplikasi ini seluruhnya hasil vibe coding
> Agen AI yang menulis kodenya, manusia yang memberi tahu apa yang harus dibuat. Wajar kalau masih ada yang kasar. Kalau ada yang rusak, terlihat aneh, atau kurang, **[silakan buat issue](https://github.com/emberlinelabs/cindertrack/issues)**, sekecil apa pun.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Chat dengan Claude tempat lima subagen bekerja bersamaan, masing-masing dengan logonya dan apa yang sedang dikerjakannya. Di sampingnya terbuka subagen dari Codex: seratus permintaan membaca 12 baris, sebelumnya 1.200.">
</picture>

[**Mulai dalam dua menit**](#mulai) · [Panduan](guide/README.md) · [Yang perlu diketahui dulu](#yang-perlu-diketahui-dulu)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="Putar film, 28 detik: papan seperti di bandara menampilkan 22 agen coding. Sepuluh di antaranya mengerjakan satu tugas masing-masing, satu bertanya dan dijawab dari ponsel, lalu kesepuluh tugas itu masuk ke main."></picture></a>

## Apa yang berbeda di sini

### "Selesai" perlu bukti

Agen tidak bisa begitu saja bilang sudah selesai. Ia menyebut sebuah perintah, misalnya tes Anda atau sebuah pengukuran, dan **CinderTrack sendiri yang menjalankan perintah itu**. Anda melihat apa yang lulus, siapa yang meninjau, dan apa yang belum diperiksa siapa pun. Kalau setelah itu ada file yang berubah, buktinya tidak berlaku lagi dan agen kembali bekerja.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="CinderTrack di komputer dan ponsel. Di komputer, sebuah tugas sudah siap: 3 tes lulus, tidak ada kesalahan ditemukan, belum dicoba di aplikasi yang berjalan, dan ada tombol untuk commit dan push. Di ponsel, agen bertanya gambar mana dari tiga gambar yang harus dipakai.">
</picture>

### Hasil kerja semalam masuk dengan sekali tekan

Biarkan beberapa agen bekerja bersamaan, masing-masing di foldernya sendiri. Saat semuanya siap, sekali tekan memasukkan semuanya ke `main`, satu demi satu, masing-masing diuji di atas yang sebelumnya. Yang gagal hanya menghentikan dirinya sendiri. Agen hanya dipanggil kalau ada konflik atau tes yang gagal; selain itu tidak ada token yang terpakai.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Semua tugas dari semua proyek. Tiga di antaranya siap, dan satu tombol memasukkan ketiganya: satu demi satu, masing-masing diuji di atas yang sebelumnya.">
</picture>

### Lima agen dalam satu chat

Mintalah subagen: di gambar pertama, Claude menyerahkan pekerjaan ke Codex, Antigravity, OpenCode, Pi, dan satu Claude lagi. Buka masing-masing di samping chat, atau hentikan satu saja.

### Chat dan terminal milik agen adalah satu

Buka terminal milik agen di samping chatnya: percakapannya sama. Ketik atau jawab pertanyaan di sisi mana pun, dan itu muncul di keduanya. Berlaku untuk Claude Code, Codex, OpenCode, dan Antigravity, tidak di Windows.

### Satu browser untuk Anda dan agen Anda

Aplikasi ini punya browser di dalamnya, juga di ponsel. Aktifkan untuk agen, lalu mereka membuka halaman yang mereka ubah, melihat, menekan, dan mengetik, sementara Anda menonton. Ambil alih kapan saja.

### Agen menggambar apa yang sulit dikatakan

Grafik, tabel, formulir, atau halaman kecil muncul langsung di chat. Tekan tombol di dalamnya, dan agen mengetahuinya.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="Chat tempat Claude menggambar grafik sebuah hari pasar. Di sampingnya, di browser aplikasi, halaman yang baru saja diubahnya, dengan tombol untuk mengambil alih.">
</picture>

### Cukup dengan ponsel

Ikuti pekerjaannya, jawab pertanyaan, pilih gambar, izinkan perintah, masukkan tugas. Ponsel menghubungi komputer Anda lewat [Tailscale](https://tailscale.com), jaringan pribadi milik Anda, tanpa server kami di antaranya. Atau buka ke internet, atau ke Wi-Fi di rumah.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Tiga ponsel: daftar chat dengan yang menunggu keputusan di paling atas, sebuah tugas dengan bukti dan tombol untuk memasukkannya, dan sebuah pertanyaan dengan gambar untuk dipilih.">
</picture>

### Pagar, dan batas atas

Bosan terus menekan "ya"? Biarkan agen bekerja **Di dalam pagar**. Di macOS dan Linux, sistem Anda sendiri yang membuatnya hanya bisa menulis di foldernya dan menjauhkannya dari kunci Anda, jadi ia tidak perlu bertanya. Jaringan tetap terbuka.

Beri sebuah tugas jatah dari kuota mingguan, misalnya 5%. Begitu habis, agen berhenti dan bertanya kepada Anda, dan sisa minggu itu tetap milik Anda. Sejauh ini fitur ini berlaku untuk Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Di kiri, pilihan tentang apa yang boleh dilakukan agen sendiri, diatur ke Di dalam pagar. Di kanan, tugas yang sudah memakai batasnya sebesar 5% dari seminggu dan bertanya apakah boleh memakai lebih banyak.">
</picture>

### Dan yang memang Anda harapkan

- Tutup aplikasinya, dan agen menyelesaikan gilirannya
- Perubahan, commit, dan pull request di samping chat
- Jadwal, komputer Anda yang lain lewat SSH, sebuah API
- Baris perintah, dan aplikasi untuk terminal yang [Anda build sendiri](terminal.md)
- 22 tema warna, 8 gaya, 3 tata letak, terang dan gelap, dalam 16 bahasa

<img src="pictures/looks.webp" alt="Satu jendela dalam delapan garis miring, masing-masing dengan tema warna berbeda, gelap di kiri dan terang di kanan.">

## Mulai

Anda perlu [Node](https://nodejs.org) 24 atau lebih baru, Git 2.40 atau lebih baru, dan satu agen coding yang sudah terpasang dan sudah masuk ke akunnya.

```sh
npx cindertrack start --open
```

npm bertanya sekali apakah boleh mengunduh CinderTrack. Lalu browser terbuka dan Anda langsung masuk. Pilih folder proyek, tulis apa yang Anda inginkan, lalu tekan Enter. Untuk sebuah tugas, tekan dulu tanda plus di kotak pesan dan pilih **Jadikan tugas**.

Aplikasi berjalan sampai Anda menekan Ctrl+C. Untuk memakainya dari ponsel, buka **Pengaturan**, **Perangkat dan pengguna**, lalu tekan **Buka untuk ponsel**.

Atau [unduh aplikasi desktopnya](https://github.com/emberlinelabs/cindertrack/releases/latest) untuk macOS, Windows, atau Linux.

Baru di sini? [Get started](guide/start.md) (dalam bahasa Inggris) memandu Anda di hari pertama.

### Dari kode sumber

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

Perintah terakhir membangun aplikasi dan membukanya. Cara [memperbaruinya](details.md#update) nanti (dalam bahasa Inggris).

## Yang perlu diketahui dulu

- **Agen bekerja dengan hak akses Anda.** Tanpa pagar, agen bisa melakukan apa pun yang bisa Anda lakukan di komputer Anda. Karena itu chat baru bertanya sebelum bertindak. [SECURITY.md](../SECURITY.md) menjelaskan apa yang terlindungi dan apa yang tidak.
- **Masih muda, dan sejauh ini baru dipakai di macOS dan iPhone.** Di Linux baru tesnya yang dijalankan. Belum ada yang mencoba Windows.
- **Aplikasi desktop untuk Windows tidak ditandatangani**: [begini cara membukanya](details.md#the-desktop-app).

## Agen yang bisa dipakai

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH, dan GitHub Copilot** sudah dicoba.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP, dan Qwen Code ditambahkan berdasarkan dokumen pembuatnya, dan aplikasi mengatakannya sebelum Anda memulainya. Agen Anda sendiri juga bisa [ditambahkan](../adapters/README.md).

## Bacaan selanjutnya

- [Panduan](guide/README.md): cara melakukan sesuatu, satu halaman pendek untuk masing-masing
- [Secara rinci](details.md): cara kerjanya, seberapa cepat, cara memperbarui atau menghapusnya
- [Di terminal](terminal.md), dan [API-nya](api.md)
- [Bila ada yang salah](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) dan [CHANGELOG.md](../CHANGELOG.md)

CinderTrack tidak punya server dan tidak mengumpulkan data penggunaan. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
