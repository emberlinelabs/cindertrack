<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · 日本語 · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**どのコーディングエージェントも脱線させません。** タスクを渡すと、検証済みで返ってきます。

CinderTrackは、Claude CodeやCodexなどのコーディングエージェントをあなたのコンピュータで動かし、1つのアプリにまとめます。ブラウザでも、デスクトップでも、スマートフォンでも使えます。使うのは、すでにお持ちのエージェントとプランです。無料のオープンソースで、アカウントは要りません。

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[これらと、ほか16種類](#使えるエージェント)

> [!IMPORTANT]
> ### このアプリはすべてバイブコーディングで作られています
> コードを書いたのはAIエージェントで、人は何を作るかを伝えました。粗いところもあります。動かない、表示がおかしい、機能が足りないと感じたら、どんなに小さなことでも[**気軽にissueを立ててください**](https://github.com/emberlinelabs/cindertrack/issues)。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Claudeとのチャットで、5つのサブエージェントが同時に働いている。それぞれにロゴと、いましていることが付く。横にはCodexのサブエージェントが開いていて、100回のリクエストで読む行が1,200行から12行になった。">
</picture>

[**2分で始める**](#はじめる) · [ガイド](guide/README.md) · [最初に知っておいてほしいこと](#最初に知っておいてほしいこと)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="動画を再生（28秒）。空港のような案内板に22のコーディングエージェントが並ぶ。そのうち10が1つずつタスクに取り組み、1つが質問してスマートフォンから答えをもらい、10件のタスクすべてがmainに取り込まれる。"></picture></a>

## ほかと違うところ

### 「完了」には検証が必要

エージェントは「終わりました」と言うだけでは済みません。テストや計測などのコマンドを挙げ、**CinderTrackがそのコマンドを自分で実行します**。何に合格したか、誰がレビューしたか、まだ誰も確かめていないことは何かがわかります。そのあとでファイルが変わると検証は無効になり、エージェントは作業に戻ります。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="コンピュータとスマートフォンのCinderTrack。コンピュータではタスクが1つ完了していて、テスト3件に合格、問題は見つからず、実際のアプリではまだ試していないことと、コミットしてプッシュするボタンが表示されている。スマートフォンでは、エージェントが3枚の画像のどれを使うか尋ねている。">
</picture>

### 一晩分の作業を、ワンクリックで取り込む

複数のエージェントを、それぞれ専用のフォルダで同時に働かせましょう。準備ができたら、1回押すだけですべてが`main`に入ります。1件ずつ、前のものの上でテストしてから取り込み、失敗したものだけが止まります。エージェントを呼ぶのはコンフリクトかテストの失敗があったときだけなので、それ以外ではトークンを使いません。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="すべてのプロジェクトのタスク一覧。3件の準備ができていて、1つのボタンで3件とも、1件ずつ前のものの上でテストしながら取り込める。">
</picture>

### ひとつのチャットに5つのエージェント

サブエージェントを頼んでみましょう。最初の画像では、ClaudeがCodex、Antigravity、OpenCode、Pi、そしてもうひとつのClaudeに仕事を渡しています。それぞれをチャットの横に開くことも、ひとつだけ止めることもできます。

### チャットとエージェント自身のターミナルはひとつ

チャットの横に、エージェント自身のターミナルを開けます。中身は同じ会話です。どちらで入力しても、質問に答えても、両方に表示されます。Claude Code、Codex、OpenCode、Antigravityで使えます（Windowsを除く）。

### あなたとエージェントで使う、ひとつのブラウザ

アプリの中にブラウザがあります。スマートフォンでも使えます。エージェントに許可すると、変更したページを開き、見て、押して、入力します。あなたはそれを見ていられ、いつでも操作を引き継げます。

### 言葉にしにくいことは、エージェントが描く

グラフ、表、フォーム、小さなページが、チャットの中にそのまま表示されます。中のボタンを押すと、エージェントに伝わります。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="Claudeが市の立つ日のグラフを描いたチャット。その横のアプリ内ブラウザには、Claudeが変更したばかりのページと、操作を引き継ぐボタン。">
</picture>

### スマートフォンだけで足りる

進み具合を読む、質問に答える、画像を選ぶ、コマンドを許可する、タスクを取り込む。スマートフォンは、あなた専用のプライベートネットワークである[Tailscale](https://tailscale.com)でコンピュータにつながり、間に私たちのサーバーは入りません。インターネットに公開することも、自宅の同じWi-Fiで使うこともできます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="3台のスマートフォン。判断待ちが一番上に並ぶチャットの一覧、検証結果と取り込みボタンのあるタスク、画像から選ぶ質問。">
</picture>

### 柵と、上限

「はい」を押し続けるのに疲れたら、エージェントを**柵の中で**動かしましょう。macOSとLinuxでは、システム自体が書き込みをそのフォルダの中だけに制限し、鍵にも触れさせないので、確認は要りません。ネットワークは制限されません。

タスクに、週間枠の5%といった予算を渡せます。使い切るとエージェントは止まって尋ね、その週の残りはあなたのものです。今のところClaudeで使えます。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="左は、エージェントが自分の判断でできることの選択で、「柵の中で」になっている。右は、週の5%という上限を使い切り、もっと使ってよいか尋ねているタスク。">
</picture>

### もちろん、これも

- アプリを閉じても、エージェントは自分の番を終える
- チャットの横に、変更、コミット、プルリクエスト
- スケジュール、SSH経由のほかのコンピューター、API
- コマンドラインと、[自分でビルドする](terminal.md)ターミナル用アプリ
- 22のカラーテーマ、8つのスタイル、3つのレイアウト、昼と夜、16の言語

<img src="pictures/looks.webp" alt="1つのウィンドウを斜めに8つに分け、それぞれ別のカラーテーマで表示したもの。左が暗く、右が明るい。">

## はじめる

[Node](https://nodejs.org) 24以降、Git 2.40以降、それにインストールとログインが済んだコーディングエージェントが1つ必要です。

```sh
npx cindertrack start --open
```

npmがCinderTrackを取得してよいか一度だけ尋ねます。そのあと、ログイン済みの状態でブラウザが開きます。プロジェクトのフォルダを選び、やってほしいことを書いてEnterを押してください。タスクにするときは、先にメッセージ欄の「+」を押して**タスクにする**を選びます。

アプリはCtrl+Cを押すまで動き続けます。スマートフォンから使うには、**設定**の**デバイスとユーザー**を開き、**スマートフォン用に開く**を押します。

[デスクトップアプリをダウンロード](https://github.com/emberlinelabs/cindertrack/releases/latest)することもできます（macOS、Windows、Linux）。

はじめての方は[Get started](guide/start.md)（英語）をどうぞ。最初の1日を案内します。

### ソースから動かす

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

最後のコマンドがアプリをビルドして開きます。[更新のしかた](details.md#update)（英語）もご覧ください。

## 最初に知っておいてほしいこと

- **エージェントはあなたの権限で動きます。** 柵がなければ、エージェントはあなたのコンピュータであなたと同じことができます。そのため新しいチャットでは、実行する前に確認が入ります。何が守られ、何が守られないかは[SECURITY.md](../SECURITY.md)にあります。
- **まだ新しく、これまでに使ったのはmacOSとiPhoneだけです。** Linuxではテストを実行しただけです。Windowsはまだ誰も試していません。
- **Windows用のデスクトップアプリは署名されていません**。[開き方はこちら](details.md#the-desktop-app)。

## 使えるエージェント

**Claude Code、Codex、Pi、OpenCode、Antigravity、DSH、GitHub Copilot**は試しました。

Aider、Amp、Cline、Continue、Crush、Cursor、Droid、Gemini CLI、Goose、Grok、Hermes、Kilo、Kimi Code、OMP、Qwen Codeは、メーカーの文書をもとに追加したもので、始める前にアプリがそう伝えます。自分のエージェントを[追加する](../adapters/README.md)こともできます。

## もっと読む

- [ガイド](guide/README.md)：やり方を、それぞれ短い1ページで
- [詳しく](details.md)：しくみ、速さ、更新と削除のしかた
- [ターミナルで](terminal.md)、[API](api.md)
- [うまくいかないとき](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md)と[CHANGELOG.md](../CHANGELOG.md)

CinderTrackにはサーバーがなく、利用データも集めません。[MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
