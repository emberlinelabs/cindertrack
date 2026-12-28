<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · 繁體中文

**把任務交給程式設計 Agent，拿回來的是驗證過的結果。**

CinderTrack 在你自己的電腦上執行 Claude Code、Codex 和其他程式設計 Agent，並把它們集中在一個 App 裡：瀏覽器、桌面和手機都能用。它使用你已經有的 Agent 和方案。免費、開放原始碼，不需要帳號。

> [!IMPORTANT]
> ### 這個 App 完全是 vibe coding 做出來的
> 程式碼由 AI Agent 撰寫，人只負責告訴它們要做什麼。難免有粗糙的地方。如果有東西壞了、看起來怪怪的或少了什麼，不管多小，都[**歡迎開 issue**](https://github.com/emberlinelabs/cindertrack/issues)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="電腦和手機上的 CinderTrack。電腦上有一個任務已就緒：3 個測試通過，沒有發現問題，尚未在執行中的 App 裡試過，還有一個提交並推送的按鈕。手機上，一個 Agent 在問三張圖片該用哪一張。">
</picture>

[**兩分鐘上手**](#開始使用) · [指南](guide/README.md) · [先知道這些](#先知道這些)

## 有什麼不一樣

### 說「完成」要有依據

Agent 不能只說一句做完了。它要提出一個指令，例如你的測試或一次測量，然後**由 CinderTrack 親自執行這個指令**。你能看到哪些通過了、誰審查過、還有什麼沒人檢查。之後只要有檔案變更，驗證就失效，Agent 會回去繼續做。

### 一個晚上的工作，按一下全部併入

讓幾個 Agent 同時工作，各用各的資料夾。都就緒之後，按一下就能全部併入 `main`：逐個併入，每個都在前一個之上重新測試，失敗的只會停下它自己。只有遇到衝突或測試失敗才會叫 Agent，其他情況不花 token。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="所有專案的所有任務。其中三個已就緒，一個按鈕就能全部併入：逐個進行，每個都在前一個之上重新測試。">
</picture>

### 一道圍欄，勝過一百次詢問

不想再一直按「是」？讓 Agent 在**圍欄之內**工作。在 macOS 和 Linux 上，由系統本身限制它只能寫入自己的資料夾，也碰不到你的金鑰，所以它不需要詢問。網路不受限制。

### 為方案設一個上限

分給任務一部分週額度，例如 5%。用完之後 Agent 會停下來問你，這一週剩下的額度仍然是你的。目前支援 Claude。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="左邊是選擇 Agent 可以自行做什麼的選單，選的是「圍欄之內」。右邊是一個已用完每週 5% 上限的任務，正在詢問能不能繼續使用。">
</picture>

### 關掉 App，Agent 照樣工作

每個對話都有自己的行程。關掉視窗、更新 CinderTrack，就算它當掉了，Agent 也會做完這一輪，等你回來時，它做的一切都在。

### 有手機就夠了

查看進度、回答問題、挑選圖片、允許指令、併入任務。手機透過 [Tailscale](https://tailscale.com)，也就是你自己的私人網路連到電腦，中間沒有我們的伺服器。什麼都不想裝？在家裡連同一個 Wi-Fi 也可以。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="三支手機：對話清單，需要你決定的排在最前面；一個有驗證結果和併入按鈕的任務；一個可以從圖片中選擇的問題。">
</picture>

### 外觀隨你喜歡

15 種配色主題、8 種風格、3 種版面、淺色和深色，16 種語言。

<img src="pictures/looks.webp" alt="一個視窗斜分成八條，每條是不同的配色主題，左邊深色，右邊淺色。">

該有的也都有：對話旁邊的變更、提交和 Pull Request，能把工作交給其他廠商 Agent 的 Agent，排程，透過 SSH 連線的其他電腦，完整的終端機 App，以及 API。Agent 甚至可以在 App 裡為你做出表格、圖表或小頁面。

## 開始使用

你需要 [Node](https://nodejs.org) 24 或更新的版本、Git 2.40 或更新的版本，以及一個已安裝並登入的程式設計 Agent。

```sh
npx cindertrack start --open
```

npm 會問一次是否可以下載 CinderTrack。然後瀏覽器會開啟，而且已經登入。選一個專案資料夾，寫下你要什麼，按 Enter。要交給它一個任務，先點訊息框的加號，選擇**設為任務**。

在你按下 Ctrl+C 之前，App 會一直執行。要在手機上使用，打開**設定**裡的**裝置與使用者**，按**開放給手機**。

第一次使用？[Get started](guide/start.md)（英文）會帶你走過第一天。

## 先知道這些

- **Agent 擁有和你一樣的權限。** 沒有圍欄時，你在電腦上能做的，Agent 都能做。所以新對話在動作前會先問你。哪些有保護、哪些沒有，請看 [SECURITY.md](../SECURITY.md)。
- **它還很新，目前只在 macOS 上用過。** 在 Linux 上只執行過它的測試。Windows 和真的 iPhone 還沒有人試過，只在同樣大小的瀏覽器裡檢查過。
- **桌面 App 沒有簽章**，目前也沒有下載，請[自己建置](../CONTRIBUTING.md#build-it)。

## 支援哪些 Agent

**Claude Code、Codex、Pi、OpenCode、Antigravity 和 DSH** 都實際試過。Cursor、Gemini CLI、GitHub Copilot、Goose、Amp、Aider 等是依照各家的文件加入的，啟動之前 App 會告訴你這一點。你自己的 Agent 也可以[接進來](../adapters/README.md)，往往只要一個檔案。

## 接著讀什麼

以下頁面是英文的。

| 你想 | 閱讀 |
|---|---|
| 學習怎麼做某件事 | [指南](guide/README.md)，每件事一頁，都很短 |
| 確切了解它怎麼運作、有多快、如何更新或移除 | [CinderTrack 詳解](details.md) |
| 了解哪些有保護、哪些內容會離開你的電腦 | [SECURITY.md](../SECURITY.md) |
| 在終端機或指令稿裡使用 | [在終端機裡](terminal.md)、[API](api.md) |
| 回報問題 | [出問題時](guide/troubles.md) |
| 修改程式碼 | [CONTRIBUTING.md](../CONTRIBUTING.md)、[CHANGELOG.md](../CHANGELOG.md) |

CinderTrack 沒有伺服器，也不收集使用資料。[MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
