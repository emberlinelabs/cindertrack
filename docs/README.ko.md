<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · 한국어 · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**모든 코딩 에이전트가 궤도를 벗어나지 않게 하세요.** 작업을 맡기고, 검증된 결과로 돌려받으세요.

CinderTrack은 Claude Code, Codex 같은 코딩 에이전트를 내 컴퓨터에서 실행하고 하나의 앱으로 모아 줘요. 브라우저, 데스크톱, 휴대폰에서 모두 쓸 수 있어요. 이미 가지고 있는 에이전트와 요금제를 그대로 써요. 무료 오픈 소스이고 계정도 필요 없어요.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[이 에이전트들과 16개 더](#함께-쓸-수-있는-에이전트)

> [!IMPORTANT]
> ### 이 앱은 전부 바이브 코딩으로 만들었어요
> 코드는 AI 에이전트가 쓰고, 사람은 무엇을 만들지 알려 줬어요. 아직 거친 부분이 있어요. 무언가 고장 나거나, 이상해 보이거나, 빠져 있다면 아무리 작은 것이라도 **[편하게 이슈를 남겨 주세요](https://github.com/emberlinelabs/cindertrack/issues)**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Claude와의 채팅에서 서브에이전트 다섯이 동시에 일한다. 저마다 로고와 지금 하는 일이 보인다. 그 옆에는 Codex의 서브에이전트가 열려 있다. 요청 백 번에 읽는 행이 1,200개에서 12개로 줄었다.">
</picture>

[**2분 만에 시작하기**](#시작하기) · [가이드](guide/README.md) · [먼저 알아 둘 점](#먼저-알아-둘-점)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="영상 재생, 28초: 공항 안내판 같은 판에 코딩 에이전트 22개가 나온다. 그중 열 개가 작업을 하나씩 맡고, 하나가 질문해 휴대폰에서 답을 받고, 작업 열 개가 모두 main에 반영된다."></picture></a>

## 무엇이 다른가요

### "완료"에는 검증이 필요해요

에이전트는 끝났다고 말만 할 수 없어요. 테스트나 측정 같은 명령을 대면 **CinderTrack이 그 명령을 직접 실행해요**. 무엇이 통과했는지, 누가 리뷰했는지, 아직 아무도 확인하지 않은 것은 무엇인지 볼 수 있어요. 그 뒤에 파일이 바뀌면 검증은 무효가 되고 에이전트는 다시 일하러 가요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="컴퓨터와 휴대폰에서 본 CinderTrack. 컴퓨터에는 준비된 작업이 하나 있다. 테스트 3개 통과, 발견된 문제 없음, 실행 중인 앱에서는 아직 써 보지 않음, 그리고 커밋하고 푸시하는 버튼. 휴대폰에서는 에이전트가 그림 세 장 중 무엇을 쓸지 묻고 있다.">
</picture>

### 하룻밤 작업을 한 번에 반영

여러 에이전트를 각자의 폴더에서 동시에 일하게 하세요. 준비가 되면 한 번 눌러 모두 `main`에 반영해요. 하나씩 차례로, 앞의 것 위에서 테스트한 뒤 반영하고, 실패한 것만 멈춰요. 충돌이 있거나 테스트가 실패했을 때만 에이전트를 부르므로 그 밖에는 토큰이 들지 않아요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="모든 프로젝트의 작업 목록. 세 개가 준비되었고, 버튼 하나로 세 개를 모두, 하나씩 앞의 것 위에서 테스트하며 반영한다.">
</picture>

### 한 채팅에 다섯 에이전트

서브에이전트를 부탁해 보세요. 첫 번째 그림에서는 Claude가 Codex, Antigravity, OpenCode, Pi와 또 다른 Claude에게 일을 맡겨요. 하나씩 채팅 옆에 열어 보거나, 하나만 멈출 수 있어요.

### 채팅과 에이전트의 터미널은 하나예요

채팅 옆에 에이전트 자체의 터미널을 여세요. 같은 대화예요. 어느 쪽에서 입력하거나 질문에 답해도 양쪽에 나타나요. Claude Code, Codex, OpenCode, Antigravity에서 되고, Windows에서는 안 돼요.

### 나와 에이전트가 함께 쓰는 브라우저

앱 안에 브라우저가 있고, 휴대폰에서도 돼요. 에이전트에게 켜 주면 바꾼 페이지를 열어 보고, 누르고, 입력해요. 그동안 지켜보다가 언제든 넘겨받을 수 있어요.

### 말로 하기 어려운 것은 에이전트가 그려요

차트, 표, 양식, 작은 페이지가 채팅 안에 바로 나타나요. 그 안의 버튼을 누르면 에이전트가 알아요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="Claude가 장날의 차트를 그린 채팅. 그 옆 앱 브라우저에는 Claude가 방금 바꾼 페이지와 넘겨받는 버튼.">
</picture>

### 휴대폰이면 충분해요

진행 상황을 읽고, 질문에 답하고, 그림을 고르고, 명령을 허용하고, 작업을 반영하세요. 휴대폰은 나만의 사설 네트워크인 [Tailscale](https://tailscale.com)로 컴퓨터에 연결되고, 그 사이에 저희 서버는 없어요. 인터넷에 열거나, 집에서 같은 Wi-Fi로 쓸 수도 있어요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="휴대폰 세 대. 결정을 기다리는 채팅이 맨 위에 있는 목록, 검증 결과와 반영 버튼이 있는 작업, 그림 중에서 고르는 질문.">
</picture>

### 울타리와 한도

"예"를 누르는 데 지쳤나요? 에이전트를 **울타리 안에서** 일하게 하세요. macOS와 Linux에서는 시스템이 직접 자기 폴더에만 쓸 수 있게 하고 내 키에는 손대지 못하게 하므로, 물어볼 필요가 없어요. 네트워크는 막지 않아요.

작업에 주간 한도의 일부, 예를 들어 5%를 주세요. 다 쓰면 에이전트가 멈추고 물어보고, 그 주의 나머지는 그대로 남아요. 지금은 Claude에서 쓸 수 있어요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="왼쪽은 에이전트가 스스로 해도 되는 일을 고르는 메뉴로, 울타리 안에서로 설정되어 있다. 오른쪽은 한 주의 5%라는 한도를 다 쓰고 더 써도 되는지 묻는 작업.">
</picture>

### 그리고 기대하는 것들

- 앱을 닫아도 에이전트는 자기 차례를 끝내요
- 채팅 옆에 변경 사항, 커밋, 풀 리퀘스트
- 일정, SSH로 연결한 다른 컴퓨터, API
- 명령줄, 그리고 [직접 빌드하는](terminal.md) 터미널용 앱
- 색상 테마 22개, 스타일 8개, 레이아웃 3개, 낮과 밤, 16개 언어

<img src="pictures/looks.webp" alt="창 하나를 비스듬히 여덟 조각으로 나누어 조각마다 다른 색 테마로 보여 준다. 왼쪽은 어둡고 오른쪽은 밝다.">

## 시작하기

[Node](https://nodejs.org) 24 이상, Git 2.40 이상, 그리고 설치와 로그인을 마친 코딩 에이전트 하나가 필요해요.

```sh
npx cindertrack start --open
```

npm이 CinderTrack을 받아도 되는지 한 번 물어봐요. 그다음 이미 로그인된 상태로 브라우저가 열려요. 프로젝트 폴더를 고르고, 원하는 것을 적고, Enter를 누르세요. 작업으로 맡기려면 먼저 메시지 상자의 더하기를 누르고 **작업으로 만들기**를 고르세요.

앱은 Ctrl+C를 누를 때까지 실행돼요. 휴대폰에서 쓰려면 **설정**, **기기와 사용자**를 열고 **휴대폰에서 열 수 있게 하기**를 누르세요.

아니면 macOS, Windows, Linux용 [데스크톱 앱을 내려받으세요](https://github.com/emberlinelabs/cindertrack/releases/latest).

처음이라면 [Get started](guide/start.md)(영어)가 첫날을 안내해 줘요.

### 소스에서 실행하기

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

마지막 명령이 앱을 빌드해서 열어요. 나중에 [업데이트하는 방법](details.md#update)(영어)도 있어요.

## 먼저 알아 둘 점

- **에이전트는 내 권한으로 일해요.** 울타리가 없으면 에이전트는 내 컴퓨터에서 내가 할 수 있는 일을 모두 할 수 있어요. 그래서 새 채팅은 실행하기 전에 먼저 물어봐요. 무엇이 보호되고 무엇이 보호되지 않는지는 [SECURITY.md](../SECURITY.md)에 있어요.
- **아직 초기이고, 지금까지는 macOS와 iPhone에서만 써 봤어요.** Linux에서는 테스트만 실행해 봤어요. Windows는 아직 아무도 써 보지 않았어요.
- **Windows용 데스크톱 앱은 서명되지 않았어요**. [여는 방법](details.md#the-desktop-app)을 보세요.

## 함께 쓸 수 있는 에이전트

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH, GitHub Copilot**은 써 봤어요.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP, Qwen Code는 만든 곳의 문서를 보고 추가했고, 시작하기 전에 앱이 그렇게 알려 줘요. 자신만의 에이전트도 [추가할 수 있어요](../adapters/README.md).

## 더 읽을거리

- [가이드](guide/README.md): 하는 방법을 짧은 한 페이지씩
- [자세히](details.md): 작동 방식, 속도, 업데이트와 제거 방법
- [터미널에서](terminal.md), 그리고 [API](api.md)
- [문제가 생겼을 때](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md)와 [CHANGELOG.md](../CHANGELOG.md)

CinderTrack에는 서버가 없고 사용 데이터도 모으지 않아요. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
