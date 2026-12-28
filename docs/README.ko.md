<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · 한국어 · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**코딩 에이전트에게 작업을 맡기고, 검증된 결과로 돌려받으세요.**

CinderTrack은 Claude Code, Codex 같은 코딩 에이전트를 내 컴퓨터에서 실행하고 하나의 앱으로 모아 줘요. 브라우저, 데스크톱, 휴대폰에서 모두 쓸 수 있어요. 이미 가지고 있는 에이전트와 요금제를 그대로 써요. 무료 오픈 소스이고 계정도 필요 없어요.

> [!IMPORTANT]
> ### 이 앱은 전부 바이브 코딩으로 만들었어요
> 코드는 AI 에이전트가 쓰고, 사람은 무엇을 만들지 알려 줬어요. 아직 거친 부분이 있어요. 무언가 고장 나거나, 이상해 보이거나, 빠져 있다면 아무리 작은 것이라도 **[편하게 이슈를 남겨 주세요](https://github.com/emberlinelabs/cindertrack/issues)**.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="컴퓨터와 휴대폰에서 본 CinderTrack. 컴퓨터에는 준비된 작업이 하나 있다. 테스트 3개 통과, 발견된 문제 없음, 실행 중인 앱에서는 아직 써 보지 않음, 그리고 커밋하고 푸시하는 버튼. 휴대폰에서는 에이전트가 그림 세 장 중 무엇을 쓸지 묻고 있다.">
</picture>

[**2분 만에 시작하기**](#시작하기) · [가이드](guide/README.md) · [먼저 알아 둘 점](#먼저-알아-둘-점)

## 무엇이 다른가요

### "완료"에는 검증이 필요해요

에이전트는 끝났다고 말만 할 수 없어요. 테스트나 측정 같은 명령을 대면 **CinderTrack이 그 명령을 직접 실행해요**. 무엇이 통과했는지, 누가 리뷰했는지, 아직 아무도 확인하지 않은 것은 무엇인지 볼 수 있어요. 그 뒤에 파일이 바뀌면 검증은 무효가 되고 에이전트는 다시 일하러 가요.

### 하룻밤 작업을 한 번에 반영

여러 에이전트를 각자의 폴더에서 동시에 일하게 하세요. 준비가 되면 한 번 눌러 모두 `main`에 반영해요. 하나씩 차례로, 앞의 것 위에서 테스트한 뒤 반영하고, 실패한 것만 멈춰요. 충돌이 있거나 테스트가 실패했을 때만 에이전트를 부르므로 그 밖에는 토큰이 들지 않아요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="모든 프로젝트의 작업 목록. 세 개가 준비되었고, 버튼 하나로 세 개를 모두, 하나씩 앞의 것 위에서 테스트하며 반영한다.">
</picture>

### 백 번 묻는 대신 울타리 하나

"예"를 누르는 데 지쳤나요? 에이전트를 **울타리 안에서** 일하게 하세요. macOS와 Linux에서는 시스템이 직접 자기 폴더에만 쓸 수 있게 하고 내 키에는 손대지 못하게 하므로, 물어볼 필요가 없어요. 네트워크는 막지 않아요.

### 요금제에 한도를 정하세요

작업에 주간 한도의 일부, 예를 들어 5%를 주세요. 다 쓰면 에이전트가 멈추고 물어보고, 그 주의 나머지는 그대로 남아요. 지금은 Claude에서 쓸 수 있어요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="왼쪽은 에이전트가 스스로 해도 되는 일을 고르는 메뉴로, 울타리 안에서로 설정되어 있다. 오른쪽은 한 주의 5%라는 한도를 다 쓰고 더 써도 되는지 묻는 작업.">
</picture>

### 앱을 닫아도 에이전트는 계속해요

채팅마다 별도의 프로세스가 있어요. 창을 닫거나, CinderTrack을 업데이트하거나, 앱이 멈춰도 에이전트는 하던 일을 끝내고, 돌아오면 그동안 한 일이 모두 남아 있어요.

### 휴대폰이면 충분해요

진행 상황을 읽고, 질문에 답하고, 그림을 고르고, 명령을 허용하고, 작업을 반영하세요. 휴대폰은 나만의 사설 네트워크인 [Tailscale](https://tailscale.com)로 컴퓨터에 연결되고, 그 사이에 저희 서버는 없어요. 아무것도 설치하고 싶지 않다면 집에서 같은 Wi-Fi로도 쓸 수 있어요.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="휴대폰 세 대. 결정을 기다리는 채팅이 맨 위에 있는 목록, 검증 결과와 반영 버튼이 있는 작업, 그림 중에서 고르는 질문.">
</picture>

### 원하는 모습 그대로

색 테마 15가지, 스타일 8가지, 레이아웃 3가지, 밝은 화면과 어두운 화면, 16개 언어.

<img src="pictures/looks.webp" alt="창 하나를 비스듬히 여덟 조각으로 나누어 조각마다 다른 색 테마로 보여 준다. 왼쪽은 어둡고 오른쪽은 밝다.">

기대할 만한 것도 모두 있어요. 채팅 옆에서 보는 변경 사항과 커밋, 풀 리퀘스트, 다른 회사의 에이전트에게 일을 넘기는 에이전트, 일정, SSH로 연결하는 다른 컴퓨터, 터미널용 전체 앱, 그리고 API. 에이전트가 앱 안에 표나 차트, 작은 페이지를 만들어 줄 수도 있어요.

## 시작하기

[Node](https://nodejs.org) 24 이상, Git 2.40 이상, 그리고 설치와 로그인을 마친 코딩 에이전트 하나가 필요해요.

```sh
npx cindertrack start --open
```

npm이 CinderTrack을 받아도 되는지 한 번 물어봐요. 그다음 이미 로그인된 상태로 브라우저가 열려요. 프로젝트 폴더를 고르고, 원하는 것을 적고, Enter를 누르세요. 작업으로 맡기려면 먼저 메시지 상자의 더하기를 누르고 **작업으로 만들기**를 고르세요.

앱은 Ctrl+C를 누를 때까지 실행돼요. 휴대폰에서 쓰려면 **설정**, **기기와 사용자**를 열고 **휴대폰에서 열 수 있게 하기**를 누르세요.

처음이라면 [Get started](guide/start.md)(영어)가 첫날을 안내해 줘요.

## 먼저 알아 둘 점

- **에이전트는 내 권한으로 일해요.** 울타리가 없으면 에이전트는 내 컴퓨터에서 내가 할 수 있는 일을 모두 할 수 있어요. 그래서 새 채팅은 실행하기 전에 먼저 물어봐요. 무엇이 보호되고 무엇이 보호되지 않는지는 [SECURITY.md](../SECURITY.md)에 있어요.
- **아직 초기이고, 지금까지는 macOS에서만 써 봤어요.** Linux에서는 테스트만 실행해 봤어요. Windows와 실제 iPhone은 아직 아무도 써 보지 않았고, 그 크기의 브라우저로만 확인했어요.
- **데스크톱 앱에는 서명이 없고**, 아직 내려받을 수 있는 파일도 없으니 [직접 빌드](../CONTRIBUTING.md#build-it)하세요.

## 함께 쓸 수 있는 에이전트

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH**는 직접 써 봤어요. Cursor, Gemini CLI, GitHub Copilot, Goose, Amp, Aider 등은 만든 곳의 문서를 보고 추가했고, 시작하기 전에 앱이 그 사실을 알려 줘요. 내 에이전트도 [추가할](../adapters/README.md) 수 있고, 대개 파일 하나면 돼요.

## 더 읽을거리

아래 페이지는 영어로 되어 있어요.

| 하고 싶은 일 | 읽을 페이지 |
|---|---|
| 어떻게 하는지 배우기 | [가이드](guide/README.md), 한 가지에 짧은 한 쪽 |
| 정확한 동작 방식, 속도, 업데이트와 삭제 방법 알아보기 | [CinderTrack 자세히 보기](details.md) |
| 무엇이 보호되고 무엇이 컴퓨터 밖으로 나가는지 알아보기 | [SECURITY.md](../SECURITY.md) |
| 터미널이나 스크립트에서 쓰기 | [터미널에서](terminal.md), [API](api.md) |
| 버그 신고하기 | [문제가 생겼을 때](guide/troubles.md) |
| 코드 고치기 | [CONTRIBUTING.md](../CONTRIBUTING.md), [CHANGELOG.md](../CHANGELOG.md) |

CinderTrack에는 서버가 없고 사용 데이터도 모으지 않아요. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
