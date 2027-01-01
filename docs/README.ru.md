<img src="../web/public/icon.svg" width="72" alt="">

# CinderTrack

[English](../README.md) · [Deutsch](README.de.md) · [Bahasa Indonesia](README.id.md) · [日本語](README.ja.md) · [한국어](README.ko.md) · Русский · [Türkçe](README.tr.md) · [简体中文](README.zh-CN.md) · [繁體中文](README.zh-TW.md) · [Tiếng Việt](README.vi.md)

**Держите всех своих ИИ-агентов на верном пути.** Дайте им задачу. Получите её обратно с подтверждением.

CinderTrack запускает Claude Code, Codex и других агентов для программирования на вашем компьютере и собирает их в одном приложении: в браузере, на рабочем столе и в телефоне. Он работает с теми агентами и подписками, которые у вас уже есть. Он бесплатный, с открытым кодом и не требует аккаунта.

<p>
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/claude.svg" width="28" height="28" alt="Claude Code" title="Claude Code">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/codex.svg" width="28" height="28" alt="Codex" title="Codex"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/pi.svg" width="28" height="28" alt="Pi" title="Pi">&nbsp;&nbsp;
<picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode-night.svg"><img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/opencode.svg" width="28" height="28" alt="OpenCode" title="OpenCode"></picture>&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/antigravity.svg" width="28" height="28" alt="Antigravity" title="Antigravity">&nbsp;&nbsp;
<img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/web/parts/logos/dsh.svg" width="28" height="28" alt="DSH" title="DSH">
</p>

[Эти и ещё 16](#с-какими-агентами-он-работает)

> [!IMPORTANT]
> ### Это приложение целиком написано вайбкодингом
> Код писали ИИ-агенты, а человек говорил им, что делать. Шероховатости будут. Если что-то ломается, выглядит странно или чего-то не хватает, **[смело создавайте issue](https://github.com/emberlinelabs/cindertrack/issues)**, даже по мелочам.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/five-night.webp">
  <img src="pictures/five-day.webp" alt="Чат с Claude, в котором одновременно работают пять субагентов, у каждого логотип и то, чем он сейчас занят. Рядом открыт субагент Codex: сто запросов читают 12 строк, а раньше 1200.">
</picture>

[**Начать за две минуты**](#с-чего-начать) · [Руководства](guide/README.md) · [Что нужно знать заранее](#что-нужно-знать-заранее)

<a href="https://cindertrack.com/#film"><picture><source media="(prefers-reduced-motion: reduce)" srcset="pictures/film.webp"><img src="pictures/film-moving.webp" alt="Посмотреть ролик, 28 секунд: на табло, как в аэропорту, 22 агента для программирования. Десять из них работают каждый над своей задачей, один задаёт вопрос и получает ответ с телефона, и все десять задач попадают в main."></picture></a>

## Чем он отличается

### «Готово» требует подтверждения

Агент не может просто сказать, что закончил. Он называет команду, например ваши тесты или замер, и **CinderTrack сам выполняет эту команду**. Вы видите, что прошло, кто проверил и чего не проверил никто. Если после этого файл изменится, подтверждение перестаёт действовать, и агент возвращается к работе.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/hero-night.webp">
  <img src="pictures/hero-day.webp" alt="CinderTrack на компьютере и в телефоне. На компьютере готова задача: 3 теста пройдены, ошибок не найдено, в работающем приложении не проверено, и кнопка, которая делает коммит и push. В телефоне агент спрашивает, какую из трёх картинок взять.">
</picture>

### Работа за вечер принимается одним нажатием

Пусть несколько агентов работают одновременно, каждый в своей папке. Когда они закончат, одно нажатие перенесёт всё в `main`: одну задачу за другой, каждая проверяется тестами поверх предыдущей. Неудачная остановит только себя. Агента для этого зовут, только если есть конфликт или упал тест, а в остальном токены не тратятся.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/land-night.webp">
  <img src="pictures/land-day.webp" alt="Все задачи всех проектов. Три из них готовы, и одна кнопка принимает все три: одну за другой, каждая проверяется поверх предыдущей.">
</picture>

### Пять агентов в одном чате

Попросите субагентов: на первой картинке Claude раздаёт работу Codex, Antigravity, OpenCode, Pi и ещё одному Claude. Любого можно открыть рядом с чатом или остановить отдельно.

### Чат и собственный терминал агента — одно целое

Откройте рядом с чатом собственный терминал агента: это тот же разговор. Пишите или отвечайте на вопрос с любой стороны, и это появится на обеих. Работает с Claude Code, Codex, OpenCode и Antigravity, но не в Windows.

### Один браузер для вас и ваших агентов

В приложении есть свой браузер, в том числе на телефоне. Включите его для агентов, и они откроют изменённую страницу, посмотрят, нажмут и напечатают, а вы будете это видеть. Перехватить управление можно в любой момент.

### Агенты рисуют то, что трудно сказать

График, таблица, форма или небольшая страница появляется прямо в чате. Нажмите в ней кнопку, и агент об этом узнает.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-night.webp">
  <img src="https://raw.githubusercontent.com/emberlinelabs/cindertrack/main/docs/pictures/together-day.webp" alt="Чат, в котором Claude нарисовал график базарного дня. Рядом, в браузере приложения, страница, которую он только что изменил, с кнопкой, чтобы перехватить управление.">
</picture>

### Достаточно телефона

Следите за работой, отвечайте на вопросы, выбирайте картинку, разрешайте команды, принимайте задачи. Телефон связывается с компьютером через [Tailscale](https://tailscale.com), вашу собственную частную сеть, и нашего сервера между ними нет. Или откройте доступ из интернета, или дома через общую сеть Wi-Fi.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/phones-night.webp">
  <img src="pictures/phones-day.webp" alt="Три телефона: список чатов, где сверху те, что ждут решения; задача с подтверждением и кнопкой, которая её принимает; и вопрос с картинками на выбор.">
</picture>

### Ограда и предел

Устали нажимать «да»? Выберите для агента режим **В ограде**. На macOS и Linux сама система позволит ему писать только в его папке и не подпустит к вашим ключам, поэтому спрашивать ему не о чем. Сеть остаётся открытой.

Дайте задаче часть недельного лимита, например 5 %. Когда она израсходована, агент останавливается и спрашивает вас, а остаток недели по-прежнему ваш. Пока это работает с Claude.

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="pictures/control-night.webp">
  <img src="pictures/control-day.webp" alt="Слева выбор того, что агент может делать сам: выбран режим «В ограде». Справа задача, которая израсходовала свой предел в 5 % недели и спрашивает, можно ли потратить больше.">
</picture>

### И то, чего вы ожидаете

- Закройте приложение, и агенты закончат свой ход
- Изменения, коммиты и pull request рядом с чатом
- Расписания, другие ваши компьютеры по SSH, API
- Командная строка и приложение для терминала, которое вы [собираете сами](terminal.md)
- 22 цветовых тем, 8 стилей, 3 раскладки, день и ночь, 16 языков

<img src="pictures/looks.webp" alt="Одно окно, разделённое на восемь косых полос, каждая в своей цветовой теме: слева тёмные, справа светлые.">

## С чего начать

Нужны [Node](https://nodejs.org) 24 или новее, Git 2.40 или новее и один агент для программирования, который уже установлен и в который выполнен вход.

```sh
npx cindertrack start --open
```

npm один раз спросит, можно ли скачать CinderTrack. Затем откроется браузер, вход уже выполнен. Выберите папку проекта, напишите, что нужно сделать, и нажмите Enter. Чтобы дать задачу, сначала нажмите плюс в поле сообщения и выберите **Сделать задачей**.

Приложение работает, пока вы не нажмёте Ctrl+C. Чтобы пользоваться им с телефона, откройте **Настройки**, **Устройства и люди** и нажмите **Открыть для телефона**.

Или [скачайте приложение для компьютера](https://github.com/emberlinelabs/cindertrack/releases/latest): macOS, Windows или Linux.

Впервые здесь? [Get started](guide/start.md) (на английском) проведёт вас через первый день.

### Из исходного кода

```sh
git clone https://github.com/emberlinelabs/cindertrack.git
cd cindertrack
npm ci
npm run try
```

Последняя команда собирает приложение и открывает его. Позже его можно [обновить](details.md#update) (на английском).

## Что нужно знать заранее

- **Агенты работают с вашими правами.** Без ограды агент может на вашем компьютере всё, что можете вы. Поэтому новые чаты сначала спрашивают, а потом действуют. Что защищено, а что нет, написано в [SECURITY.md](../SECURITY.md).
- **Приложение молодое, и пока им пользовались только на macOS и на iPhone.** На Linux запускались только его тесты. Windows ещё никто не пробовал.
- **Приложение для Windows не подписано**: [как его открыть](details.md#the-desktop-app).

## С какими агентами он работает

**Claude Code, Codex, Pi, OpenCode, Antigravity, DSH и GitHub Copilot** опробованы.

Aider, Amp, Cline, Continue, Crush, Cursor, Droid, Gemini CLI, Goose, Grok, Hermes, Kilo, Kimi Code, OMP и Qwen Code добавлены по документации их разработчиков, и приложение говорит об этом до запуска. Своего агента тоже можно [добавить](../adapters/README.md).

## Что читать дальше

- [Руководства](guide/README.md): как что делается, по короткой странице на каждое
- [Подробно](details.md): как он устроен, насколько быстр, как его обновить или удалить
- [В терминале](terminal.md) и [API](api.md)
- [Если что-то не так](guide/troubles.md)
- [CONTRIBUTING.md](../CONTRIBUTING.md) и [CHANGELOG.md](../CHANGELOG.md)

У CinderTrack нет сервера, и он не собирает данные об использовании. [MIT](../LICENSE). Copyright (c) 2026 CinderTrack contributors
