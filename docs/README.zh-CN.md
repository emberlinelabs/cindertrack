<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · 简体中文 · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**让所有编程 Agent 都不跑偏。** 把任务交给它们，拿回来的是验证过的结果。

CinderTrack 在你自己的电脑上运行 Claude Code、Codex 和其他编程 Agent，并把它们集中到一个应用里：浏览器、桌面和手机上都能用。它使用你已有的 Agent 和套餐。免费、开源，不需要账号。

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[以上这些，还有 16 个](#支持哪些-agent)

> [!IMPORTANT]
> ### 这个应用完全是 vibe coding 出来的
> 代码由 AI Agent 编写，人只负责告诉它们要做什么。难免有粗糙的地方。如果有什么坏了、看着不对或者缺了，不管多小，都[**欢迎提 issue**](https://github.com/emberlinelabs/cindertrack/issues)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="和 Claude 的一个聊天，五个子 Agent 同时工作，各自带着标志和正在做的事。旁边打开的是 Codex 的子 Agent：一百次请求只读 12 行，之前是 1,200 行。">
</picture>

[**两分钟上手**](#开始使用) · [指南](guide/README.md) · [使用前要知道的](#使用前要知道的)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="播放影片，28 秒：一块机场那样的翻牌显示屏列出 22 个编程 Agent。其中十个各做一个任务，一个提出问题并从手机得到回答，最后十个任务全部合入 main。"></picture></a>

## 有什么不一样

### 说“完成”要有依据

Agent 不能只说一句做完了。它要给出一条命令，比如你的测试或一次测量，然后**由 CinderTrack 亲自运行这条命令**。你能看到哪些通过了、谁审查过、还有什么没人检查。之后只要有文件改动，验证就作废，Agent 会回去继续做。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="电脑和手机上的 CinderTrack。电脑上有一个任务已就绪：3 个测试通过，没有发现问题，尚未在运行的应用里试过，还有一个提交并推送的按钮。手机上，一个 Agent 在问三张图片该用哪一张。">
</picture>

### 一晚上的工作，点一下全部合入

让几个 Agent 同时工作，各用各的文件夹。都就绪以后，点一下就能全部合入 `main`：逐个合入，每个都在前一个之上重新测试，失败的只会停下它自己。只有遇到冲突或测试失败才会叫 Agent，其余情况不花 token。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="所有项目的所有任务。其中三个已就绪，一个按钮就能全部合入：逐个进行，每个都在前一个之上重新测试。">
</picture>

### 一个聊天里五个 Agent

让它去叫子 Agent：第一张图里，Claude 把工作分给了 Codex、Antigravity、OpenCode、Pi 和另一个 Claude。每一个都可以在聊天旁边打开，也可以单独停下。

### 聊天和 Agent 自己的终端是一体的

在聊天旁边打开 Agent 自己的终端：是同一段对话。在哪一边输入或回答问题，两边都会显示。支持 Claude Code、Codex、OpenCode 和 Antigravity，Windows 上不支持。

### 你和 Agent 共用一个浏览器

应用里自带浏览器，手机上也能用。为 Agent 开启后，它们会打开自己改过的页面，查看、点击、输入，你可以一直看着，随时接手。

### 难以言说的，Agent 画出来

图表、表格、表单或小页面直接出现在聊天里。点一下里面的按钮，Agent 就会知道。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="一个聊天，Claude 在里面画了集市日的图表。旁边是应用内的浏览器，显示它刚改过的页面，还有一个接手的按钮。">
</picture>

### 有手机就够了

查看进展、回答问题、挑选图片、批准命令、合入任务。手机通过 [Tailscale](https://tailscale.com)，也就是你自己的私有网络连到电脑，中间没有我们的服务器。也可以对互联网开放，或者在家里连同一个 Wi-Fi。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="三部手机：对话列表，需要你决定的排在最前；一个带验证结果和合入按钮的任务；一个可以从图片中选择的问题。">
</picture>

### 一道围栏，一个上限

不想再一直点“是”？让 Agent 在**围栏之内**工作。在 macOS 和 Linux 上，由系统本身限制它只能写自己的文件夹，也碰不到你的密钥，所以它不需要询问。网络不受限制。

给任务分配一部分周额度，比如 5%。用完以后 Agent 会停下来问你，这一周剩下的额度仍然归你。目前支持 Claude。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="左边是选择 Agent 可以自行做什么的菜单，选中的是“围栏之内”。右边是一个已用完每周 5% 上限的任务，正在询问能否继续使用。">
</picture>

### 还有你期待的这些

- 关掉应用，Agent 也会做完这一轮
- 聊天旁边就有更改、提交和拉取请求
- 定时任务、通过 SSH 连接的其他电脑、API
- 命令行，以及需要[自己构建](terminal.md)的终端应用
- 22 种颜色主题、8 种风格、3 种布局、日间和夜间，16 种语言

<img src="pictures/looks.webp" alt="一个窗口斜分成八条，每条是不同的配色主题，左边深色，右边浅色。">

## 开始使用

你需要 [Node](https://nodejs.org) 24 或更新版本、Git 2.40 或更新版本，以及一个已安装并登录的编程 Agent。

```sh
npx cindertrack start --open
```

npm 会问一次是否可以下载 CinderTrack。然后浏览器会打开，直接就是登录状态。选一个项目文件夹，写下你想要什么，按 Enter。要交给它一个任务，先点消息框的加号，选择**设为任务**。

按 Ctrl+C 之前，应用会一直运行。要在手机上使用，打开**设置**里的**设备和用户**，点**对手机开放**。

也可以[下载桌面应用](https://github.com/emberlinelabs/cindertrack/releases/latest)，支持 macOS、Windows 和 Linux。

第一次使用？[Get started](guide/start.md)（英文）会带你走过第一天。

### 从源码运行

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

最后一条命令会构建并打开应用。以后[如何更新](details.md#update)（英文）。

## 使用前要知道的

- **Agent 拥有和你一样的权限。** 没有围栏时，你在电脑上能做的，Agent 都能做。所以新对话在操作前会先问你。哪些有保护、哪些没有，见 [SECURITY.md](../SECURITY.md)。
- **它还很新，目前只在 macOS 和 iPhone 上用过。** 在 Linux 上只运行过它的测试。Windows 还没有人试过。
- **Windows 版桌面应用没有签名**：[这样打开它](details.md#the-desktop-app)。

## 支持哪些 Agent

**Claude Code、Codex、Pi、OpenCode、Antigravity、DSH 和 GitHub Copilot** 已经试用过。

Aider、Amp、Cline、Continue、Crush、Cursor、Droid、Gemini CLI、Goose、Grok、Hermes、Kilo、Kimi Code、OMP 和 Qwen Code 是根据各家的文档加入的，启动之前应用会说明这一点。你也可以[加入](../adapters/README.md)自己的 Agent。

## 接着读什么

- [指南](guide/README.md)：每件事怎么做，各一页短文
- [详细说明](details.md)：它如何工作、有多快、如何更新或移除
- [在终端里](terminal.md)，以及 [API](api.md)
- [出问题的时候](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) 和 [CHANGELOG.md](../CHANGELOG.md)

CinderTrack 没有服务器，也不收集使用数据。[MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
