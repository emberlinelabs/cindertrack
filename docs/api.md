# The API for other programs

With a key, a script, a workflow or another app begins a goal in CinderTrack, answers what its agent asks, and gets a branch or a pull request.
Or it begins a chat, and goes on with it message by message. Both stand in the app like any other, with the name of the key.

## A key

Open **Settings**, **API and webhooks**, and press **Add…** beside the keys. Choose what the key opens, then press **Make the key**. It is shown once. A key has

- **places**: the projects and GitHub repositories it opens. Anything else is "not found" to it.
- **a budget**: the share of your plan's week that all its goals and chats of the last seven days may use together. When it is used up, its goals wait for you and its chats stop. Only agents whose plan can be reckoned work with such a key, also as subagents: today Claude.
- **an end**, and **a time for answers**: a question that waits longer stops its goal or its chat.
- **"Its goals may push"**, off at first. While it is off, a call can choose only a landing that touches no more than the project's own: see `land` below. Keys made before this switch was there have it off.
- **"Agents need not ask for permission"**, off at first. While it is off, the agent asks before it runs commands, and only you can allow them, in the app.

A key opens nothing but `/api/v1/…`: no settings, no files, and no goals and chats but its own. Taken back, it ends at once: its open lines close, and its goals and chats at work stop. Their branches stay. Its goals do not land any more either: one in line leaves it, and one that is landing ends before its next step, unless its push or merge has begun already. Then it lands whole. What is ready waits for the person.

Every request carries it: `Authorization: Bearer ct_…`. The address is the one you open CinderTrack at. From another computer that is the address under "Devices and people"
in the settings, inside your own Tailscale network. From outside no key gets in, also when you have opened the app to the internet.

## With curl

```sh
export CINDERTRACK=http://127.0.0.1:3010
export CINDERTRACK_KEY=ct_…
```

Begin a goal. The answer is `{"goalId":"…"}`; put that into `GOAL`.

```sh example
curl -sS "$CINDERTRACK/api/v1/goals" -H "Authorization: Bearer $CINDERTRACK_KEY" \
  -H 'Idempotency-Key: faster-list-1' \
  -d '{"project": "my-project", "wish": "Make the list open in under a second"}'
```

Follow it. The line goes on until the goal is over; Ctrl-C ends only the listening.

```sh example follow
curl -sSN "$CINDERTRACK/api/v1/goals/$GOAL/events" -H "Authorization: Bearer $CINDERTRACK_KEY"
```

When `state` is `needs-you`, answer the `question`: with one of its `options`, or in your own words.

```sh example
curl -sS "$CINDERTRACK/api/v1/goals/$GOAL/answer" -H "Authorization: Bearer $CINDERTRACK_KEY" \
  -d '{"text": "Yes, sort by date"}'
```

Goals that go into the same branch land one after the other. Until its turn comes, one that is to land stays `ready`.

When it is `ready`, look at it. `proofs` says what was checked, `branch` where the work is. Then land it as the project lands its goals:

```sh example
curl -sS "$CINDERTRACK/api/v1/goals/$GOAL" -H "Authorization: Bearer $CINDERTRACK_KEY"
```

```sh example
curl -sS -X POST "$CINDERTRACK/api/v1/goals/$GOAL/land" -H "Authorization: Bearer $CINDERTRACK_KEY"
```

A chat is for work that has no single goal. It begins the same way, in a folder of its own; put the `chatId` of the answer into `CHAT`.

```sh example chat
curl -sS "$CINDERTRACK/api/v1/chats" -H "Authorization: Bearer $CINDERTRACK_KEY" \
  -d '{"project": "my-project", "text": "Why does the list load twice?"}'
```

Follow it. The line ends when the agent has nothing more to do.

```sh example chat
curl -sSN "$CINDERTRACK/api/v1/chats/$CHAT/events" -H "Authorization: Bearer $CINDERTRACK_KEY"
```

Then go on with it, or stop it while it works:

```sh example chat
curl -sS "$CINDERTRACK/api/v1/chats/$CHAT/messages" -H "Authorization: Bearer $CINDERTRACK_KEY" \
  -d '{"text": "Then load it once"}'
```

```sh example chat
curl -sS -X POST "$CINDERTRACK/api/v1/chats/$CHAT/stop" -H "Authorization: Bearer $CINDERTRACK_KEY"
```

## From GitHub Actions

The runner has to reach your computer: here it joins your Tailscale network for the time of the job. The key names this repository; CinderTrack fetches it with your own Git
sign-in. Give the key only to workflows that strangers cannot start: whoever writes the wish steers an agent.

```yaml
name: Ask CinderTrack
on:
  workflow_dispatch:
    inputs:
      wish:
        description: What should be done
        required: true
jobs:
  goal:
    runs-on: ubuntu-latest
    timeout-minutes: 180
    steps:
      - uses: tailscale/github-action@v4
        with:
          oauth-client-id: ${{ secrets.TS_OAUTH_CLIENT_ID }}
          oauth-secret: ${{ secrets.TS_OAUTH_SECRET }}
          tags: tag:ci
      - name: A goal that ends in a pull request
        shell: bash
        env:
          CINDERTRACK: ${{ vars.CINDERTRACK }}
          CINDERTRACK_KEY: ${{ secrets.CINDERTRACK_KEY }}
          WISH: ${{ inputs.wish }}
        run: |
          set -euo pipefail
          auth="Authorization: Bearer $CINDERTRACK_KEY"
          goal=$(jq -n --arg repository "https://github.com/$GITHUB_REPOSITORY" --arg wish "$WISH" \
              '{repository: $repository, wish: $wish, land: "pull-request"}' |
            curl -sS --fail-with-body "$CINDERTRACK/api/v1/goals" -H "$auth" \
              -H "Idempotency-Key: $GITHUB_RUN_ID-$GITHUB_RUN_ATTEMPT" -d @- | jq -r .goalId)
          # Ends when the goal is over. What the agent asks is shown; answer it in CinderTrack.
          curl -sSN --retry 20 --retry-all-errors "$CINDERTRACK/api/v1/goals/$goal/events" -H "$auth" | sed -un 's/^data: //p' |
            jq -r --unbuffered 'select(.question) | "::notice::" + (.question.text | gsub("[\r\n]+"; " "))'
          curl -sS --fail-with-body "$CINDERTRACK/api/v1/goals/$goal" -H "$auth" > goal.json
          jq -r '"\(.state) \(.pullRequest.address // .why // "")"' goal.json | tee -a "$GITHUB_STEP_SUMMARY"
          jq -e '.state == "done"' goal.json > /dev/null
```

## All of it

### What a key may use

`GET /api/v1/offers` answers what a call with this key can name: `projects`, each with `id`, `name` and what `land` can be there, `repositories`, `levels`, and `agents`, each with its `provider`, `name` and `models`,
and each of those with its `efforts`. Only agents are named that are installed and that this key may use.

What a key may do is fixed by the key and the project, and never by a call. So a call cannot choose the permission mode, bring a token of its own, or name a repository the key does not. A field that is not listed here is refused (`400`).

### Goals

`POST /api/v1/goals` answers `202 {"goalId"}`. At most five goals and chats of a key are worked on at once.

| Field | |
|---|---|
| `project` or `repository` | the name or id of a project, or `https://github.com/<owner>/<name>`. One of them |
| `wish` | what should be done, up to 20,000 characters. To the agent it is only words: no command, no file is read for an `@` |
| `provider`, `model`, `effort` | an agent, one of its models, and how long that thinks; left out: what you use in this project |
| `branch` | the branch the work begins from, and goes back to when it lands; left out: the one the project is at. The work itself is always on a new branch |
| `level` | `saver`, `balanced` or `thorough`; left out: that of the project |
| `land` | `commit`, `merge` (without a push), `merge-push` or `pull-request`: it lands so by itself once it is ready. Left out, it waits for `land` |

What `land` can be depends on how the project lands its goals, in its settings; a repository named by its address opens a pull request.

| The project | `land` can be | With "Its goals may push" also |
|---|---|---|
| commits | `commit` | `pull-request` |
| merges | `commit`, `merge` | `pull-request`, `merge-push` |
| opens a pull request | `commit`, `pull-request` | |
| merges and pushes | all four | |

Anything else is refused (`403`). If the project became more careful after the goal began, the goal waits for you when it is ready.

With the header `Idempotency-Key` the same call sent twice is one goal; with another wish under the same key it is refused (`422`).

`GET /api/v1/goals/:id`

| Field | |
|---|---|
| `state` | `working`, `needs-you`, `ready`, `landing`, `done`, `dropped` |
| `question` | `id`, `text`, `options`, `until`, and `for`: `you`, or `person` when only the owner can answer, in the app: a permission, a command to be allowed for good, whether the agent may call others, spend API credits or write to a chat that may do more, a larger budget, files over 50 MB in the commit |
| `proofs` | `kind`, `ok`, `old` (files changed since), `value`, `target`, `text` |
| `used` | the share of the plan's week, from 0 to 1; `null` without a plan that can be reckoned |
| `branch`, `commit`, `pullRequest` | `pullRequest` is `{address, opened}`; not `opened`: a person opens it at this address |
| `why` | why it was stopped without anybody dropping it |

`GET /api/v1/goals/:id/events` sends the same without the proofs' `text`, whole, each time something changed, as server-sent events. Their numbers are kept with the goal: with
`Last-Event-ID` you go on after a break, also when CinderTrack itself was restarted. The line ends with the goal, and `204` says that there is nothing more.

`POST /api/v1/goals/:id/…` answers with the goal as it is then.

| Address | What it takes and does |
|---|---|
| `answer` | `{"text", "question"?}`; with the `id` of the question it is refused once another one is asked |
| `send-back` | `{"text"}`: what is still to be done, when it is `ready` |
| `land` | lands it when it is `ready` |
| `drop` | gives it up and stops its agent |

### Chats

`POST /api/v1/chats` answers `202 {"chatId"}` once the chat has begun; a repository is fetched first. Its fields are `project` or `repository`, `text`, and `provider`, `model`, `effort` and `branch`, as for a goal. An
`Idempotency-Key` works as it does there. The chat gets a branch and a folder of its own, and nothing is landed: what becomes of the branch is yours to say, in the app.

`GET /api/v1/chats/:id`

| Field | |
|---|---|
| `state` | `working`, `needs-you` or `resting`: its turn is over, and it waits for the next message |
| `question` | as for a goal |
| `ended`, `why` | how the last turn ended, `done`, `stopped`, `failed` or `lost`, and what went wrong |
| `title`, `used`, `branch` | `used` is a share of the plan's week, with its subagents |

`GET /api/v1/chats/:id/events` sends `chat` with the same, each time it changed, and `words` with `{"id", "text"}`, what the agent writes: whole each time, so the same `id` again takes the place of the one before.
It ends when the chat rests. With `Last-Event-ID` you go on after a break, and `204` says that there is nothing more. If you write in this chat in the app, the program that follows it reads the answers too.

`POST /api/v1/chats/:id/…` answers with the chat as it is then.

| Address | What it takes and does |
|---|---|
| `messages` | `{"text"}`: the next turn, or while it works a message that waits for the end of this one. With an `Idempotency-Key` it is one message, also when it is sent twice |
| `answer` | `{"text", "question"?}`, as for a goal |
| `stop` | ends its turn; the chat stays |

### Refusals

A refusal is `{"error": {"code", "text"}}`: `400` not understood, `401` no key or one that is over, `403` not allowed to land like this, `404` not there or not yours, `409` not now, `413` too long, `422` see above, `429` too many
at once or the budget is used.

What a key could not begin any more it does not carry on either: `send-back`, `land` and `messages` are refused (`409`) once the person has taken the project or repository out of the key (`place-closed`), where
the agent works without asking for permission and the key may not any more (`not-free`), and where the key has a budget now that the use of this agent cannot be counted against (`no-meter`). To read, to answer a
question, to drop and to stop stay possible.

## AG-UI

`POST /api/v1/ag-ui` is a second face of the same goals for clients of [AG-UI 1.0](https://docs.ag-ui.com/spec/1.0). A thread is a goal, the last message of the user is the wish, and the place stands in
`forwardedProps.cindertrack`, with the fields above; a key that opens only one place needs none.

- A run does not wait for an answer: it ends with the outcome `interrupt`, and the next run brings the answer in `resume`. An interrupt given up (`cancelled`) drops the goal.
- `STATE_SNAPSHOT` holds what `GET` gives; what the agent writes comes as text messages.
- It ends with `success` when the goal is ready or done, with `cancelled` when it was dropped. A new message to a goal that is `ready` sends it back.
- What this protocol cannot say is left out: a run that broke off cannot be taken up in its middle (a new run on the thread shows how things stand), a message to a goal at work is refused, and
  background work is not told. For these, use the addresses above.

## Webhooks

Under **Settings**, **API and webhooks** you name an address that is called when something happens: `needs-you`, `ready`, `failed` or `done`. The body is JSON:

```json
{ "event": "needs-you", "at": "2026-05-04T10:00:00.000Z", "chat": "k3v9x2m4q8zp", "goal": null, "project": "p1a2b3c4d5e6", "asks": "run", "path": "/chat/k3v9x2m4q8zp" }
```

`title` and `words`, the last answer of the agent, are there only if you switched that on. Three headers come along: `Cindertrack-Time` in seconds, `Cindertrack-Number`, which stays the same when a call is tried again, and `Cindertrack-Signature`. To check it, in Node.js:

```js
const mine = 'sha256=' + createHmac('sha256', key).update(`${time}.${number}.${body}`).digest('hex');
const isTrue = mine.length === signature.length && timingSafeEqual(Buffer.from(mine), Buffer.from(signature));
```

Refuse a call that is older than a few minutes. Answer with a number from 200 to 299. Anything else is tried again after 1, 5 and 30 minutes, 2 and 6 hours, but for a refusal (400 to 499, other than 408, 425 and 429), which counts at once.
