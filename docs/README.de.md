<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · Deutsch · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**Halte alle deine Coding-Agenten auf Kurs.** Gib ihnen eine Aufgabe. Du bekommst sie mit Nachweis zurück.

CinderTrack lässt Claude Code, Codex und andere Coding-Agenten auf deinem eigenen Computer arbeiten und bringt sie in einer App zusammen: im Browser, auf dem Desktop und auf dem Handy. Es nutzt die Agenten und Abos, die du schon hast. Es ist kostenlos und Open Source und verlangt kein Konto.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[Diese und 16 weitere](#mit-welchen-agenten-es-geht)

> [!IMPORTANT]
> ### Diese App ist komplett „vibe coded“
> KI-Agenten haben den Code geschrieben, ein Mensch hat ihnen gesagt, was sie bauen sollen. Rechne mit Ecken und Kanten. Wenn etwas kaputtgeht, komisch aussieht oder fehlt, **[eröffne gern ein Issue](https://github.com/emberlinelabs/cindertrack/issues)**, auch wegen Kleinigkeiten.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Ein Chat mit Claude, in dem fünf Subagenten gleichzeitig arbeiten, jeder mit seinem Logo und dem, was er gerade tut. Daneben ist der von Codex offen: Hundert Anfragen lesen 12 Zeilen, vorher waren es 1.200.">
</picture>

[**In zwei Minuten loslegen**](#loslegen) · [Anleitungen](guide/README.md) · [Was du vorher wissen solltest](#was-du-vorher-wissen-solltest)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="Den Film abspielen, 28 Sekunden: Eine Anzeigetafel wie am Flughafen zeigt 22 Coding-Agenten. Zehn davon arbeiten an je einer Aufgabe, einer fragt nach und bekommt die Antwort vom Handy, und alle zehn Aufgaben werden in main übernommen."></picture></a>

## Was hier anders ist

### „Fertig“ braucht einen Nachweis

Ein Agent kann nicht einfach sagen, dass er fertig ist. Er nennt einen Befehl, zum Beispiel deine Tests oder eine Messung, und **CinderTrack führt diesen Befehl selbst aus**. Du siehst, was bestanden wurde, wer es geprüft hat und was niemand geprüft hat. Ändert sich danach eine Datei, zählt der Nachweis nicht mehr, und der Agent arbeitet weiter.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="CinderTrack auf einem Computer und einem Handy. Auf dem Computer ist eine Aufgabe fertig: 3 Tests bestanden, keine Fehler gefunden, nicht in der laufenden App ausprobiert, und ein Knopf, der committet und pusht. Auf dem Handy fragt ein Agent, welches von drei Bildern er nehmen soll.">
</picture>

### Die Arbeit eines Abends, mit einem Klick übernommen

Lass mehrere Agenten gleichzeitig arbeiten, jeden in einem eigenen Ordner. Sind sie fertig, bringt ein Klick alles nach `main`, eine Aufgabe nach der anderen, jede getestet mit denen davor. Welche scheitert, hält nur sich selbst auf. Ein Agent wird dafür nur bei einem Konflikt oder einem roten Test gerufen, sonst kostet es keine Tokens.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Alle Aufgaben aus allen Projekten. Drei davon sind fertig, und ein Knopf übernimmt alle drei: eine nach der anderen, jede getestet mit denen davor.">
</picture>

### Fünf Agenten in einem Chat

Bitte um Subagenten: Im ersten Bild gibt Claude Arbeit an Codex, Antigravity, OpenCode, Pi und einen zweiten Claude. Öffne jeden neben dem Chat oder stoppe ihn einzeln.

### Der Chat und das eigene Terminal des Agenten sind eins

Öffne neben dem Chat das eigene Terminal des Agenten: Es ist dieselbe Unterhaltung. Schreib oder beantworte eine Frage auf der einen oder der anderen Seite, und es steht auf beiden. Das geht mit Claude Code, Codex, OpenCode und Antigravity, nicht unter Windows.

### Ein Browser für dich und deine Agenten

Die App hat einen eigenen Browser, auch auf dem Handy. Schalte ihn für Agenten ein, dann öffnen sie die Seite, die sie geändert haben, sehen sie an, klicken und tippen, und du siehst dabei zu. Übernimm, wann immer du willst.

### Agenten zeichnen, was sich schwer sagen lässt

Ein Diagramm, eine Tabelle, ein Formular oder eine kleine Seite steht direkt im Chat. Klickst du dort auf eine Schaltfläche, erfährt es der Agent.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="Ein Chat, in dem Claude ein Diagramm eines Markttags gezeichnet hat. Daneben, im Browser der App, die Seite, die Claude gerade geändert hat, mit einer Schaltfläche zum Übernehmen.">
</picture>

### Dein Handy reicht

Mitlesen, eine Frage beantworten, ein Bild auswählen, einen Befehl erlauben, eine Aufgabe übernehmen. Das Handy erreicht deinen Computer über [Tailscale](https://tailscale.com), dein eigenes privates Netz, ohne einen Server von uns dazwischen. Oder öffne ihn zum Internet, oder zu Hause für dein WLAN.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Drei Handys: die Liste der Chats, zuoberst die, die eine Entscheidung brauchen; eine Aufgabe mit ihrem Nachweis und dem Knopf, der sie übernimmt; und eine Frage mit Bildern zur Auswahl.">
</picture>

### Ein Zaun und eine Obergrenze

Keine Lust mehr, ständig „Ja“ zu drücken? Lass einen Agenten **Hinter einem Zaun** arbeiten. Unter macOS und Linux lässt ihn dann dein System selbst nur in seinem Ordner schreiben und hält deine Schlüssel von ihm fern, also muss er nie fragen. Das Netz bleibt offen.

Gib einer Aufgabe einen Anteil deines Wochenlimits, etwa 5 %. Ist er verbraucht, hält der Agent an und fragt dich, und der Rest der Woche gehört weiter dir. Bisher geht das mit Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Links die Auswahl, was ein Agent von sich aus darf, eingestellt auf „Hinter einem Zaun“. Rechts eine Aufgabe, die ihre Obergrenze von 5 % der Woche verbraucht hat und fragt, ob sie mehr nehmen darf.">
</picture>

### Und was du sonst erwartest

- Schließ die App, und die Agenten bringen ihren Zug zu Ende
- Änderungen, Commits und Pull Requests neben dem Chat
- Zeitpläne, deine anderen Computer über SSH, eine API
- Eine Befehlszeile und eine App fürs Terminal, die du [selbst baust](terminal.md)
- 22 Farbthemen, 8 Stile, 3 Layouts, Tag und Nacht, in 16 Sprachen

<img src="pictures/looks.webp" alt="Ein Fenster in acht Streifen, jeder in einem anderen Farbthema, links dunkel und rechts hell.">

## Loslegen

Du brauchst [Node](https://nodejs.org) 24 oder neuer, Git 2.40 oder neuer und einen Coding-Agenten, der installiert und angemeldet ist.

```sh
npx cindertrack start --open
```

npm fragt einmal, ob es CinderTrack holen darf. Dann öffnet sich dein Browser, und du bist schon angemeldet. Wähle einen Projektordner, schreib, was du haben möchtest, und drücke Enter. Für eine Aufgabe drückst du vorher auf das Plus im Nachrichtenfeld und wählst **Als Aufgabe stellen**.

Die App läuft, bis du Ctrl+C drückst. Für das Handy öffne **Einstellungen**, **Geräte und Personen** und drücke **Für das Handy freigeben**.

Oder [lade die Desktop-App herunter](https://github.com/emberlinelabs/cindertrack/releases/latest), für macOS, Windows oder Linux.

Neu hier? [Get started](guide/start.md) (auf Englisch) führt dich durch den ersten Tag.

### Aus dem Quellcode

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

Der letzte Befehl baut die App und öffnet sie. So [aktualisierst du sie](details.md#update) später (auf Englisch).

## Was du vorher wissen solltest

- **Agenten arbeiten mit deinen Rechten.** Ohne den Zaun kann ein Agent auf deinem Computer alles, was du kannst. Neue Chats fragen deshalb, bevor sie handeln. Was geschützt ist und was nicht, steht in [SECURITY.md](../SECURITY.md).
- **Es ist jung und lief bisher nur unter macOS und auf einem iPhone.** Unter Linux liefen nur seine Tests. Windows hat noch niemand ausprobiert.
- **Die Desktop-App für Windows ist nicht signiert**: [So öffnest du sie](details.md#the-desktop-app).

## Mit welchen Agenten es geht

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH und GitHub Copilot** sind ausprobiert.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP und Qwen Code kamen nach den Dokumenten ihrer Hersteller dazu, und die App sagt das, bevor du einen startest. Einen eigenen Agenten kannst du ebenfalls [aufnehmen](../adapters/README.md).

## Wo es weitergeht

- [Die Anleitungen](guide/README.md): wie etwas geht, je eine kurze Seite
- [Im Einzelnen](details.md): wie es arbeitet, wie schnell es ist, wie du es aktualisierst oder entfernst
- [Im Terminal](terminal.md) und [die API](api.md)
- [Wenn etwas nicht stimmt](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) und [CHANGELOG.md](../CHANGELOG.md)

CinderTrack hat keinen Server und sammelt keine Nutzungsdaten. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
