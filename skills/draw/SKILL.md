---
name: draw
description: When a chart, table, form, live board, design or idea is better seen or pressed than read. How to show your own screen with surface_put, and hear what is done on it.
---

# A screen of your own

`surface_put {title, data, drawing}` gives back `surface` and `version`. It is seen while you write it, so keep this order, and `title` or `columns` before `card` or `grid`.
Give `surface` to change it, numbers with `surface_data {surface, set}`; what was typed stays. What the person does comes as a message, or as the answer of
`surface_wait {surface, for: seconds}`. For a plain question, just ask.

## A drawing

A text is a text (Markdown), a list is a column, any other part an object:

- `text` (small, tone: quiet good warn bad), `picture`: file (caption), `compare`: files, `code` (language), `difference`: a patch, `log`
- `row`, `column`, `grid` (columns), `card` (title): parts. With `"each": "/list"` they repeat one part. `tabs`: {title: part}
- `panel`: terminal browser changes files (path: a file, a terminal's name), live
- `table`: rows (columns, filter), `chart`: points (as: line bar area points, x, y)
- `progress`: number (of, label), `state`: queued working ready done failed unchecked (label), `steps`: [{label, state}]
- `choice`: options (label, many), `field`: label (kind: line long number, hint), `slider`: label (from, to, step), `date`: label (time). Each needs `"at": "/place"` in the data
- `button`: label (tell, with: [places], run, main). It tells you all that was entered

`{/place}` in a text or as a value is that place in `data`, `{./name}` one in a repeated entry. `/list/-` is the end of a list; null takes away.

## It lives without you

- `sources`: {"/place": "command"}, or {"command", "every": seconds}, {"file"}, {"state": "goals" | "chats" | "git" | "plan"}. JSON is read as data.
- `actions`: {"name": "command"}, {"open": file}, {"goal": wish}; pressed by `{"button": "Test", "run": "name"}`.

The person agrees to each command once. `save: "name"` keeps it; `file` opens it again (`.cindertrack/surfaces/name`), or an .html file. `close: true` ends it.

## Examples

A measurement:
`{"title": "Start", "drawing": {"chart": "{/ms}", "label": "ms"}, "sources": {"/ms/-": {"command": "node bench.js", "every": 30}}}`

A server and its page: `{"row": [{"panel": "terminal", "path": "dev"}, {"panel": "browser"}]}`

Your helpers: `{"grid": {"card": [{"state": "{./state}", "label": "{./title}"}]}, "each": "/chats"}` with `"/chats": {"state": "chats"}`

A table: `{"table": "{/rows}", "columns": ["file", "size"], "filter": true}`

A design: `[{"slider": "Corner", "at": "/corner", "to": 24, "tell": "corner"}, {"compare": ["a.png", "b.png"]}, {"choice": ["A", "B"], "at": "/pick"}, {"button": "Take it", "main": true}]`

A release: `[{"choice": ["Notes", "Tag"], "many": true, "at": "/done"}, {"button": "Test", "run": "test"}, {"button": "Release"}]`

## A page

What no part can do, such as motion: `page`: {height, waiting: [short lines], style, body, script}, in this order. It has `surface.data`,
`surface.onData(fn)`, `surface.set("/place", value)` and, only right after a press, `surface.tell("name", values)` and `surface.run("name")`. No network, no storage.
Our colours are CSS variables: `--ground --raised --line --ink --soft --fire`; `--face-app` names a font, without its file.

Show one thing well. The answer says what is wrong.
