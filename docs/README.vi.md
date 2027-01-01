<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · Tiếng Việt

**Giữ mọi agent lập trình đi đúng hướng.** Giao việc cho chúng. Nhận lại kèm bằng chứng.

CinderTrack chạy Claude Code, Codex và các agent lập trình khác ngay trên máy của bạn, và gom tất cả vào một app: trong trình duyệt, trên máy tính và trên điện thoại. App miễn phí, mã nguồn mở, dùng chính các agent và gói bạn đang có, và không đòi tài khoản nào.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[Các agent này và 16 agent nữa](#chạy-được-với-những-agent-nào)

> [!IMPORTANT]
> ### App này được "vibe code" hoàn toàn
> AI agent viết code, còn con người bảo chúng phải làm gì. Sẽ có chỗ chưa mượt, nên **cứ thoải mái [mở issue](https://github.com/emberlinelabs/cindertrack/issues)**, dù là chuyện nhỏ.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Một chat với Claude, trong đó năm agent phụ cùng làm việc, mỗi agent có logo và việc đang làm. Bên cạnh là agent phụ của Codex đang mở: một trăm yêu cầu chỉ đọc 12 dòng, trước đó là 1.200.">
</picture>

[**Bắt đầu trong hai phút**](#bắt-đầu) · [Hướng dẫn](guide/README.md) · [Điều cần biết trước](#điều-cần-biết-trước)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="Xem phim, 28 giây: một bảng như ở sân bay liệt kê 22 agent lập trình. Mười agent trong số đó mỗi agent làm một việc, một agent hỏi và được trả lời từ điện thoại, rồi cả mười việc được đưa về main."></picture></a>

## Ở đây có gì khác

### "Xong" thì phải có bằng chứng

Agent không thể chỉ nói là đã xong. Agent phải nêu một lệnh, chẳng hạn bộ test của bạn, và **CinderTrack tự chạy lệnh đó**. Bạn thấy cái gì đã đạt, ai đã xem lại, và phần nào chưa ai kiểm tra. Nếu sau đó có file thay đổi, bằng chứng không còn giá trị và agent phải làm tiếp.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="CinderTrack trên máy tính và trên điện thoại. Trên máy tính, một việc đã xong: 3 test đạt, không tìm thấy lỗi, chưa thử trong app đang chạy, và một nút để commit và push. Trên điện thoại, một agent hỏi nên lấy ảnh nào trong ba ảnh.">
</picture>

### Công sức cả buổi tối, đưa về bằng một lần bấm

Cho nhiều agent làm cùng lúc, mỗi agent trong một thư mục riêng. Khi chúng xong, một lần bấm đưa tất cả về `main`, lần lượt từng việc, việc sau được test trên nền các việc trước. Việc nào hỏng thì chỉ việc đó dừng lại. Không tốn token, trừ khi có xung đột hoặc test lỗi.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Mọi việc của mọi dự án. Ba việc đã xong, và một nút đưa cả ba về: lần lượt từng việc, việc sau được test trên nền các việc trước.">
</picture>

### Năm agent trong một chat

Cứ nhờ gọi agent phụ: trong ảnh đầu tiên, Claude giao việc cho Codex, Antigravity, OpenCode, Pi và một Claude nữa. Mở từng agent ngay cạnh chat, hoặc chỉ dừng riêng một agent.

### Chat và terminal của agent là một

Mở terminal của chính agent bên cạnh chat: vẫn là cuộc trò chuyện đó. Bạn gõ hay trả lời câu hỏi ở bên nào thì bên kia cũng có. Dùng được với Claude Code, Codex, OpenCode và Antigravity, chưa có trên Windows.

### Một trình duyệt cho cả bạn và agent

Trong app có sẵn trình duyệt, dùng được cả trên điện thoại. Bật cho agent dùng, và chúng mở trang vừa sửa, xem, bấm, gõ, còn bạn ngồi xem. Bạn có thể giành lại quyền điều khiển bất cứ lúc nào.

### Điều khó nói thì agent vẽ ra

Biểu đồ, bảng, biểu mẫu hay một trang nhỏ hiện ngay trong chat. Bấm một nút ở đó là agent biết.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/together-night.webp">
  <img src="pictures/together-day.webp" alt="Một chat trong đó Claude đã vẽ biểu đồ của một ngày chợ. Bên cạnh, trong trình duyệt của app, là trang Claude vừa sửa, với một nút để giành quyền điều khiển.">
</picture>

### Chỉ cần điện thoại

Trả lời câu hỏi, chọn ảnh, cho phép chạy lệnh, đưa một việc về. Điện thoại nối tới máy của bạn qua [Tailscale](https://tailscale.com), không qua máy chủ nào của chúng tôi. Bạn cũng có thể mở ra internet, hoặc chỉ trong Wi-Fi của mình.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Ba điện thoại: danh sách chat với những chat cần quyết định nằm trên cùng, một việc kèm bằng chứng và nút đưa về, và một câu hỏi có ảnh để chọn.">
</picture>

### Có hàng rào, và có mức trần

Cho agent làm **Trong hàng rào**. Trên macOS và Linux, chính hệ điều hành chỉ cho agent ghi trong thư mục của nó và giữ các key của bạn ngoài tầm với, nên agent không bao giờ phải hỏi. Mạng vẫn mở.

Cho mỗi việc một phần của gói tuần, chẳng hạn 5%. Dùng hết thì agent dừng lại và hỏi bạn. Hiện mới có với Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Bên trái là chỗ chọn agent được tự làm những gì, đang để Trong hàng rào. Bên phải là một việc đã dùng hết mức trần 5% của tuần và hỏi có được dùng thêm không.">
</picture>

### Và những gì bạn vẫn mong đợi

- Đóng app, agent vẫn làm xong lượt của mình
- Thay đổi, commit và pull request nằm ngay cạnh chat
- Lịch chạy, các máy khác của bạn qua SSH, một API
- Dòng lệnh, và một app cho terminal mà bạn [tự build](terminal.md)
- 22 bộ màu, 8 kiểu dáng, 3 bố cục, sáng và tối, trong 16 ngôn ngữ

<img src="pictures/looks.webp" alt="Một cửa sổ chia thành tám dải, mỗi dải một bộ màu khác, bên trái tối và bên phải sáng.">

## Bắt đầu

Bạn cần [Node](https://nodejs.org) 24 trở lên, Git 2.40 trở lên, và một agent lập trình đã cài và đăng nhập.

```sh
npx cindertrack start --open
```

Khi bạn cho npm tải CinderTrack về, trình duyệt sẽ mở ra, đã đăng nhập sẵn. Chọn thư mục của một dự án, viết điều bạn muốn rồi bấm Enter. Muốn giao thành một việc có bằng chứng thì bấm dấu cộng trong ô nhập trước, rồi chọn **Đặt thành việc**.

App chạy cho tới khi bạn bấm Ctrl+C. Để dùng từ điện thoại, mở **Cài đặt**, **Thiết bị và người dùng**, rồi bấm **Bật cho điện thoại**.

Hoặc [tải app cho máy tính](https://github.com/emberlinelabs/cindertrack/releases/latest) cho macOS, Windows hoặc Linux.

[Bắt đầu](guide/start.md) đi cùng bạn qua ngày đầu tiên (bằng tiếng Anh).

### Từ mã nguồn

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

Lệnh cuối build app và mở nó lên. Sau này bạn [cập nhật](details.md#update) như thế này (bằng tiếng Anh).

## Điều cần biết trước

- **Agent làm việc với quyền của bạn.** Không có hàng rào, agent làm được trên máy mọi thứ bạn làm được. Vì vậy chat mới luôn hỏi trước khi làm. [SECURITY.md](../SECURITY.md) nói rõ cái gì được bảo vệ và cái gì không.
- **App còn mới, và tới nay chỉ được dùng trên macOS và một chiếc iPhone.** Trên Linux mới chỉ chạy test. Windows thì chưa ai thử.
- **App cho Windows chưa được ký**: [cách mở app](details.md#the-desktop-app).

## Chạy được với những agent nào

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH và GitHub Copilot** đã được thử.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP và Qwen Code được thêm theo tài liệu của hãng làm ra chúng, và app nói rõ điều đó trước khi bạn chạy. Bạn cũng có thể [đưa agent của riêng mình vào](../adapters/README.md).

## Đọc tiếp ở đâu

- [Các hướng dẫn](guide/README.md): mỗi việc một trang ngắn
- [Chi tiết](details.md): cách app hoạt động, cách cập nhật hoặc gỡ bỏ
- [Trong terminal](terminal.md), và [API](api.md)
- [Khi có gì đó không ổn](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) và [CHANGELOG.md](../CHANGELOG.md)

Các trang này viết bằng tiếng Anh.

CinderTrack không có máy chủ và không thu thập dữ liệu sử dụng. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
