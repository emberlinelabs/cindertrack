<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · Deutsch · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · [Русский](README.ru.md) · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md)

**Gib deinen Coding-Agenten eine Aufgabe. Du bekommst sie mit Nachweis zurück.**

CinderTrack lässt Claude Code, Codex und andere Coding-Agenten auf deinem eigenen Computer arbeiten und bringt sie in einer App zusammen: im Browser, auf dem Desktop und auf dem Handy. Es nutzt die Agenten und Abos, die du schon hast. Es ist kostenlos und Open Source und verlangt kein Konto.

> [!IMPORTANT]
> ### Diese App ist komplett „vibe coded“
> KI-Agenten haben den Code geschrieben, ein Mensch hat ihnen gesagt, was sie bauen sollen. Rechne mit Ecken und Kanten. Wenn etwas kaputtgeht, komisch aussieht oder fehlt, **[eröffne gern ein Issue](https://github.com/emberlinelabs/cindertrack/issues)**, auch wegen Kleinigkeiten.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="CinderTrack auf einem Computer und einem Handy. Auf dem Computer ist eine Aufgabe fertig: 3 Tests bestanden, keine Fehler gefunden, nicht in der laufenden App ausprobiert, und ein Knopf, der committet und pusht. Auf dem Handy fragt ein Agent, welches von drei Bildern er nehmen soll.">
</picture>

[**In zwei Minuten loslegen**](#loslegen) · [Anleitungen](guide/README.md) · [Was du vorher wissen solltest](#was-du-vorher-wissen-solltest)

## Was hier anders ist

### „Fertig“ braucht einen Nachweis

Ein Agent kann nicht einfach sagen, dass er fertig ist. Er nennt einen Befehl, zum Beispiel deine Tests oder eine Messung, und **CinderTrack führt diesen Befehl selbst aus**. Du siehst, was bestanden wurde, wer es geprüft hat und was niemand geprüft hat. Ändert sich danach eine Datei, zählt der Nachweis nicht mehr, und der Agent arbeitet weiter.

### Die Arbeit eines Abends, mit einem Klick übernommen

Lass mehrere Agenten gleichzeitig arbeiten, jeden in einem eigenen Ordner. Sind sie fertig, bringt ein Klick alles nach `main`, eine Aufgabe nach der anderen, jede getestet mit denen davor. Welche scheitert, hält nur sich selbst auf. Ein Agent wird dafür nur bei einem Konflikt oder einem roten Test gerufen, sonst kostet es keine Tokens.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Alle Aufgaben aus allen Projekten. Drei davon sind fertig, und ein Knopf übernimmt alle drei: eine nach der anderen, jede getestet mit denen davor.">
</picture>

### Ein Zaun statt hundert Rückfragen

Keine Lust mehr, ständig „Ja“ zu drücken? Lass einen Agenten **Hinter einem Zaun** arbeiten. Unter macOS und Linux lässt ihn dann dein System selbst nur in seinem Ordner schreiben und hält deine Schlüssel von ihm fern, also muss er nie fragen. Das Netz bleibt offen.

### Eine Obergrenze für dein Abo

Gib einer Aufgabe einen Anteil deines Wochenlimits, etwa 5 %. Ist er verbraucht, hält der Agent an und fragt dich, und der Rest der Woche gehört weiter dir. Bisher geht das mit Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Links die Auswahl, was ein Agent von sich aus darf, eingestellt auf „Hinter einem Zaun“. Rechts eine Aufgabe, die ihre Obergrenze von 5 % der Woche verbraucht hat und fragt, ob sie mehr nehmen darf.">
</picture>

### App zu, Agenten arbeiten weiter

Jeder Chat hat einen eigenen Prozess. Schließ das Fenster, aktualisiere CinderTrack oder lass es abstürzen: Der Agent bringt seine Runde zu Ende, und alles, was er getan hat, ist da, wenn du zurückkommst.

### Dein Handy reicht

Mitlesen, eine Frage beantworten, ein Bild auswählen, einen Befehl erlauben, eine Aufgabe übernehmen. Das Handy erreicht deinen Computer über [Tailscale](https://tailscale.com), dein eigenes privates Netz, ohne einen Server von uns dazwischen. Ohne etwas zu installieren geht es auch zu Hause, im gemeinsamen WLAN.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Drei Handys: die Liste der Chats, zuoberst die, die eine Entscheidung brauchen; eine Aufgabe mit ihrem Nachweis und dem Knopf, der sie übernimmt; und eine Frage mit Bildern zur Auswahl.">
</picture>

### Und es sieht aus, wie du es magst

15 Farbthemen, 8 Stile, 3 Layouts, hell und dunkel, in 16 Sprachen.

<img src="pictures/looks.webp" alt="Ein Fenster in acht Streifen, jeder in einem anderen Farbthema, links dunkel und rechts hell.">

Und was du sonst erwartest: Änderungen, Commits und Pull Requests neben dem Chat, Agenten, die Arbeit an Agenten anderer Anbieter weitergeben, Zeitpläne, deine anderen Computer über SSH, eine vollständige App für das Terminal und eine API. Ein Agent kann dir sogar eine Tabelle, ein Diagramm oder eine kleine Seite in der App bauen.

## Loslegen

Du brauchst [Node](https://nodejs.org) 24 oder neuer, Git 2.40 oder neuer und einen Coding-Agenten, der installiert und angemeldet ist.

```sh
npx cindertrack start --open
```

npm fragt einmal, ob es CinderTrack holen darf. Dann öffnet sich dein Browser, und du bist schon angemeldet. Wähle einen Projektordner, schreib, was du haben möchtest, und drücke Enter. Für eine Aufgabe drückst du vorher auf das Plus im Nachrichtenfeld und wählst **Als Aufgabe stellen**.

Die App läuft, bis du Ctrl+C drückst. Für das Handy öffne **Einstellungen**, **Geräte und Personen** und drücke **Für das Handy freigeben**.

Neu hier? [Get started](guide/start.md) (auf Englisch) führt dich durch den ersten Tag.

## Was du vorher wissen solltest

- **Agenten arbeiten mit deinen Rechten.** Ohne den Zaun kann ein Agent auf deinem Computer alles, was du kannst. Neue Chats fragen deshalb, bevor sie handeln. Was geschützt ist und was nicht, steht in [SECURITY.md](../SECURITY.md).
- **Es ist jung und lief bisher nur unter macOS.** Unter Linux liefen nur seine Tests. Windows und ein echtes iPhone hat noch niemand ausprobiert, nur Browser in dieser Größe.
- **Die Desktop-App ist nicht signiert**, und einen Download gibt es noch nicht: [Bau sie selbst](../CONTRIBUTING.md#build-it).

## Mit welchen Agenten es geht

**Claude Code, Codex, Pi, OpenCode, Antigravity und DSH** wurden ausprobiert. Cursor, Gemini CLI, GitHub Copilot, Goose, Amp, Aider und weitere kamen anhand der Dokumentation ihrer Hersteller dazu; die App sagt dir das, bevor du einen davon startest. Auch einen eigenen Agenten kannst du [aufnehmen](../adapters/README.md), oft mit einer einzigen Datei.

## Wo es weitergeht

Diese Seiten sind auf Englisch.

| Du möchtest | Lies |
|---|---|
| Lernen, wie man etwas macht | [Die Anleitungen](guide/README.md), je eine kurze Seite |
| Genau wissen, wie es funktioniert, wie schnell es ist und wie man es aktualisiert oder entfernt | [CinderTrack im Detail](details.md) |
| Wissen, was geschützt ist und was deinen Computer verlässt | [SECURITY.md](../SECURITY.md) |
| Es im Terminal oder aus einem Skript nutzen | [Im Terminal](terminal.md), [die API](api.md) |
| Einen Fehler melden | [Wenn etwas nicht stimmt](guide/troubles.md) |
| Den Code ändern | [CONTRIBUTING.md](../CONTRIBUTING.md), [CHANGELOG.md](../CHANGELOG.md) |

CinderTrack hat keinen Server und sammelt keine Nutzungsdaten. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
