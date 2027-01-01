<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · 繁體中文 · [Tiếng Việt](README.vi.md)

**讓所有程式設計 Agent 都走在正軌上。** 把任務交給它們，拿回來的是驗證過的結果。

CinderTrack 在你自己的電腦上執行 Claude Code、Codex 和其他程式設計 Agent，並把它們集中在一個 App 裡：瀏覽器、桌面和手機都能用。它使用你已經有的 Agent 和方案。免費、開放原始碼，不需要帳號。

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[以上這些，還有 16 個](#支援哪些-agent)

> [!IMPORTANT]
> ### 這個 App 完全是 vibe coding 做出來的
> 程式碼由 AI Agent 撰寫，人只負責告訴它們要做什麼。難免有粗糙的地方。如果有東西壞了、看起來怪怪的或少了什麼，不管多小，都[**歡迎開 issue**](https://github.com/emberlinelabs/cindertrack/issues)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="和 Claude 的一個聊天，五個子 Agent 同時工作，各自帶著標誌和正在做的事。旁邊打開的是 Codex 的子 Agent：一百次請求只讀 12 列，之前是 1,200 列。">
</picture>

[**兩分鐘上手**](#開始使用) · [指南](guide/README.md) · [先知道這些](#先知道這些)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="播放影片，28 秒：一塊機場那樣的翻牌顯示板列出 22 個程式設計 Agent。其中十個各做一個任務，一個提出問題並從手機得到回答，最後十個任務全部併入 main。"></picture></a>

## 有什麼不一樣

### 說「完成」要有依據

Agent 不能只說一句做完了。它要提出一個指令，例如你的測試或一次測量，然後**由 CinderTrack 親自執行這個指令**。你能看到哪些通過了、誰審查過、還有什麼沒人檢查。之後只要有檔案變更，驗證就失效，Agent 會回去繼續做。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="電腦和手機上的 CinderTrack。電腦上有一個任務已就緒：3 個測試通過，沒有發現問題，尚未在執行中的 App 裡試過，還有一個提交並推送的按鈕。手機上，一個 Agent 在問三張圖片該用哪一張。">
</picture>

### 一個晚上的工作，按一下全部併入

讓幾個 Agent 同時工作，各用各的資料夾。都就緒之後，按一下就能全部併入 `main`：逐個併入，每個都在前一個之上重新測試，失敗的只會停下它自己。只有遇到衝突或測試失敗才會叫 Agent，其他情況不花 token。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="所有專案的所有任務。其中三個已就緒，一個按鈕就能全部併入：逐個進行，每個都在前一個之上重新測試。">
</picture>

### 一個聊天裡五個 Agent

讓它去叫子 Agent：第一張圖裡，Claude 把工作分給了 Codex、Antigravity、OpenCode、Pi 和另一個 Claude。每一個都可以在聊天旁邊打開，也可以單獨停下。

### 聊天和 Agent 自己的終端機是一體的

在聊天旁邊開啟 Agent 自己的終端機：是同一段對話。在哪一邊輸入或回答問題，兩邊都會顯示。支援 Claude Code、Codex、OpenCode 和 Antigravity，Windows 上不支援。

### 你和 Agent 共用一個瀏覽器

App 內建瀏覽器，手機上也能用。為 Agent 開啟後，它們會打開自己改過的頁面，查看、點按、輸入，你可以一直看著，隨時接手。

### 難以言說的，Agent 畫出來

圖表、表格、表單或小頁面直接出現在聊天裡。按一下裡面的按鈕，Agent 就會知道。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="一個聊天，Claude 在裡面畫了市集日的圖表。旁邊是 App 內的瀏覽器，顯示它剛改過的頁面，還有一個接手的按鈕。">
</picture>

### 有手機就夠了

查看進度、回答問題、挑選圖片、允許指令、併入任務。手機透過 [Tailscale](https://tailscale.com)，也就是你自己的私人網路連到電腦，中間沒有我們的伺服器。也可以對網際網路開放，或者在家裡連同一個 Wi-Fi。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="三支手機：對話清單，需要你決定的排在最前面；一個有驗證結果和併入按鈕的任務；一個可以從圖片中選擇的問題。">
</picture>

### 一道圍欄，一個上限

不想再一直按「是」？讓 Agent 在**圍欄之內**工作。在 macOS 和 Linux 上，由系統本身限制它只能寫入自己的資料夾，也碰不到你的金鑰，所以它不需要詢問。網路不受限制。

分給任務一部分週額度，例如 5%。用完之後 Agent 會停下來問你，這一週剩下的額度仍然是你的。目前支援 Claude。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="左邊是選擇 Agent 可以自行做什麼的選單，選的是「圍欄之內」。右邊是一個已用完每週 5% 上限的任務，正在詢問能不能繼續使用。">
</picture>

### 還有你期待的這些

- 關掉 App，Agent 也會做完這一輪
- 聊天旁邊就有變更、提交和拉取請求
- 排程、透過 SSH 連線的其他電腦、API
- 命令列，以及需要[自己建置](terminal.md)的終端機 App
- 22 種顏色主題、8 種風格、3 種版面、日間和夜間，16 種語言

<img src="pictures/looks.webp" alt="一個視窗斜分成八條，每條是不同的配色主題，左邊深色，右邊淺色。">

## 開始使用

你需要 [Node](https://nodejs.org) 24 或更新的版本、Git 2.40 或更新的版本，以及一個已安裝並登入的程式設計 Agent。

```sh
npx cindertrack start --open
```

npm 會問一次是否可以下載 CinderTrack。然後瀏覽器會開啟，而且已經登入。選一個專案資料夾，寫下你要什麼，按 Enter。要交給它一個任務，先點訊息框的加號，選擇**設為任務**。

在你按下 Ctrl+C 之前，App 會一直執行。要在手機上使用，打開**設定**裡的**裝置與使用者**，按**開放給手機**。

也可以[下載桌面 App](https://github.com/emberlinelabs/cindertrack/releases/latest)，支援 macOS、Windows 和 Linux。

第一次使用？[Get started](guide/start.md)（英文）會帶你走過第一天。

### 從原始碼執行

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

最後一個指令會建置並開啟 App。之後[如何更新](details.md#update)（英文）。

## 先知道這些

- **Agent 擁有和你一樣的權限。** 沒有圍欄時，你在電腦上能做的，Agent 都能做。所以新對話在動作前會先問你。哪些有保護、哪些沒有，請看 [SECURITY.md](../SECURITY.md)。
- **它還很新，目前只在 macOS 和 iPhone 上用過。** 在 Linux 上只執行過它的測試。Windows 還沒有人試過。
- **Windows 版桌面 App 沒有簽章**：[這樣開啟它](details.md#the-desktop-app)。

## 支援哪些 Agent

**Claude Code、Codex、Pi、OpenCode、Antigravity、DSH 和 GitHub Copilot** 已經試用過。

Aider、Amp、Cline、Continue、Crush、Cursor、Droid、Gemini CLI、Goose、Grok、Hermes、Kilo、Kimi Code、OMP 和 Qwen Code 是依照各家的文件加入的，啟動之前 App 會說明這一點。你也可以[加入](../adapters/README.md)自己的 Agent。

## 接著讀什麼

- [指南](guide/README.md)：每件事怎麼做，各一頁短文
- [詳細說明](details.md)：它如何運作、有多快、如何更新或移除
- [在終端機裡](terminal.md)，以及 [API](api.md)
- [出問題的時候](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) 和 [CHANGELOG.md](../CHANGELOG.md)

CinderTrack 沒有伺服器，也不收集使用資料。[MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
