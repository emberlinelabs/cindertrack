<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · 简体中文 · [繁體中文](README.zh-TW.md)

**把任务交给编程 Agent，拿回来的是验证过的结果。**

CinderTrack 在你自己的电脑上运行 Claude Code、Codex 和其他编程 Agent，并把它们集中到一个应用里：浏览器、桌面和手机上都能用。它使用你已有的 Agent 和套餐。免费、开源，不需要账号。

> [!IMPORTANT]
> ### 这个应用完全是 vibe coding 出来的
> 代码由 AI Agent 编写，人只负责告诉它们要做什么。难免有粗糙的地方。如果有什么坏了、看着不对或者缺了，不管多小，都[**欢迎提 issue**](https://github.com/emberlinelabs/cindertrack/issues)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="电脑和手机上的 CinderTrack。电脑上有一个任务已就绪：3 个测试通过，没有发现问题，尚未在运行的应用里试过，还有一个提交并推送的按钮。手机上，一个 Agent 在问三张图片该用哪一张。">
</picture>

[**两分钟上手**](#开始使用) · [指南](guide/README.md) · [使用前要知道的](#使用前要知道的)

## 有什么不一样

### 说“完成”要有依据

Agent 不能只说一句做完了。它要给出一条命令，比如你的测试或一次测量，然后**由 CinderTrack 亲自运行这条命令**。你能看到哪些通过了、谁审查过、还有什么没人检查。之后只要有文件改动，验证就作废，Agent 会回去继续做。

### 一晚上的工作，点一下全部合入

让几个 Agent 同时工作，各用各的文件夹。都就绪以后，点一下就能全部合入 `main`：逐个合入，每个都在前一个之上重新测试，失败的只会停下它自己。只有遇到冲突或测试失败才会叫 Agent，其余情况不花 token。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="所有项目的所有任务。其中三个已就绪，一个按钮就能全部合入：逐个进行，每个都在前一个之上重新测试。">
</picture>

### 一道围栏，胜过一百次询问

不想再一直点“是”？让 Agent 在**围栏之内**工作。在 macOS 和 Linux 上，由系统本身限制它只能写自己的文件夹，也碰不到你的密钥，所以它不需要询问。网络不受限制。

### 给套餐设一个上限

给任务分配一部分周额度，比如 5%。用完以后 Agent 会停下来问你，这一周剩下的额度仍然归你。目前支持 Claude。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="左边是选择 Agent 可以自行做什么的菜单，选中的是“围栏之内”。右边是一个已用完每周 5% 上限的任务，正在询问能否继续使用。">
</picture>

### 关掉应用，Agent 照样工作

每个对话都有自己的进程。关掉窗口、更新 CinderTrack，哪怕它崩溃了，Agent 也会做完这一轮，等你回来时，它做的一切都在。

### 有手机就够了

查看进展、回答问题、挑选图片、批准命令、合入任务。手机通过 [Tailscale](https://tailscale.com)，也就是你自己的私有网络连到电脑，中间没有我们的服务器。什么都不想装？在家里连同一个 Wi-Fi 也可以。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="三部手机：对话列表，需要你决定的排在最前；一个带验证结果和合入按钮的任务；一个可以从图片中选择的问题。">
</picture>

### 外观随你喜欢

15 种配色主题、8 种风格、3 种布局、浅色和深色，16 种语言。

<img src="pictures/looks.webp" alt="一个窗口斜分成八条，每条是不同的配色主题，左边深色，右边浅色。">

该有的也都有：对话旁边的更改、提交和拉取请求，能把工作交给其他厂商 Agent 的 Agent，定时任务，通过 SSH 连接的其他电脑，完整的终端应用，以及 API。Agent 甚至可以在应用里为你做出表格、图表或小页面。

## 开始使用

你需要 [Node](https://nodejs.org) 24 或更新版本、Git 2.40 或更新版本，以及一个已安装并登录的编程 Agent。

```sh
npx cindertrack start --open
```

npm 会问一次是否可以下载 CinderTrack。然后浏览器会打开，直接就是登录状态。选一个项目文件夹，写下你想要什么，按 Enter。要交给它一个任务，先点消息框的加号，选择**设为任务**。

按 Ctrl+C 之前，应用会一直运行。要在手机上使用，打开**设置**里的**设备和用户**，点**对手机开放**。

第一次使用？[Get started](guide/start.md)（英文）会带你走过第一天。

## 使用前要知道的

- **Agent 拥有和你一样的权限。** 没有围栏时，你在电脑上能做的，Agent 都能做。所以新对话在操作前会先问你。哪些有保护、哪些没有，见 [SECURITY.md](../SECURITY.md)。
- **它还很新，目前只在 macOS 上用过。** 在 Linux 上只运行过它的测试。Windows 和真正的 iPhone 还没有人试过，只在同样大小的浏览器里检查过。
- **桌面应用没有签名**，目前也没有下载，请[自己构建](../CONTRIBUTING.md#build-it)。

## 支持哪些 Agent

**Claude Code、Codex、Pi、OpenCode、Antigravity 和 DSH** 都实际试过。Cursor、Gemini CLI、GitHub Copilot、Goose、Amp、Aider 等是按各家的文档加入的，启动之前应用会告诉你这一点。你自己的 Agent 也可以[接入](../adapters/README.md)，往往只要一个文件。

## 接着读什么

以下页面是英文的。

| 你想 | 阅读 |
|---|---|
| 学习怎么做某件事 | [指南](guide/README.md)，每件事一页，都很短 |
| 确切了解它怎么工作、有多快、如何更新或卸载 | [CinderTrack 详解](details.md) |
| 了解哪些有保护、哪些内容会离开你的电脑 | [SECURITY.md](../SECURITY.md) |
| 在终端或脚本里使用 | [在终端里](terminal.md)、[API](api.md) |
| 报告问题 | [出问题时](guide/troubles.md) |
| 修改代码 | [CONTRIBUTING.md](../CONTRIBUTING.md)、[CHANGELOG.md](../CHANGELOG.md) |

CinderTrack 没有服务器，也不收集使用数据。[MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
