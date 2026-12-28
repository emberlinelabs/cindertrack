import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { AgentOptions, Permission } from '../../../protocol/commands.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { keptFor } from '../../kept.ts';
import { processesBelow, signal } from '../../processes.ts';
import { adapterSuite } from '../../testkit/suite.ts';
import type { Times } from '../open.ts';
import { hermes } from '../profiles/hermes.ts';
import { Chat, newFolder, overIn, standIn, wordsIn } from './help.ts';
import { storeIn } from './hermes-store.ts';

const how = (permission: Permission, more: Partial<AgentOptions> = {}) => ({ options: { model: null, effort: null, permission, fast: false, ...more } });
const code = (wanted: string, words = /./) => (error: Error & { code?: string }) => error.code === wanted && words.test(error.message);
const choose = (choiceId: string) => ({ kind: 'choice' as const, choiceId });
const tools = { address: 'http://127.0.0.1:1/mcp', token: 't', names: ['goal_ready'] };
const acts = (events: AgentEvent[]) => events.flatMap((event) => (event.type === 'act' && event.state !== 'running' ? [[event.act.kind, event.state]] : []));
const said = (events: AgentEvent[]) => events.flatMap((event) => (event.type === 'said' ? [event.text] : []));
const cancelled = { outcome: 'cancelled' };

function world(times: Partial<Times> = {}) {
  const its = standIn(hermes, 'hermes', times, path.join(import.meta.dirname, 'stand-in-hermes.ts'));
  const store = storeIn(its.environment.HERMES_HOME);
  const mark = (name: string) => writeFileSync(path.join(its.home, name), '');
  const folder = newFolder();
  return {
    ...its, store, mark, folder,
    /** The kinds of requests it was sent, and what each brought. */
    open: (change: Parameters<typeof its.start>[0] = {}) => Chat.open(its.adapter, its.start({ folder, ...change })),
    /** One that Hermes has kept, begun in this program of its own. */
    kept(source: string) {
      store.session('old', { created_source: source, cwd: folder, last_activity_at: 1_000 });
      store.message('old', 'user', 'before');
      return { resume: { agentSession: 'old', asNew: false } };
    },
  };
}

const suite = world();
await suite.adapter.find(suite.environment);
adapterSuite('hermes', () => suite.adapter, {
  start: () => suite.start(), talk: { text: 'talk', says: 'Crêpes, 🌧️ then crème' }, act: 'act', hang: 'hang',
  ask: { text: 'ask', answer: choose('allow_once') }, unknownTool: { text: 'unknown', name: 'teleport' }, limitMs: 20_000,
});

// ---- What it is and has

test('it asks, edits or asks nothing; what it has no mode for is refused before anything is started', async () => {
  const { adapter, open, noted } = world();
  assert.deepEqual(adapter.abilities.permissions, ['ask', 'edits', 'free']);
  for (const permission of ['fenced', 'plan', 'read', 'auto'] as const) await assert.rejects(open(how(permission)), code('no-permission'), permission);
  assert.deepEqual(noted('start'), []);
  const chat = await open();
  await assert.rejects(chat.agent.change!({ permission: 'plan' }), code('no-permission'));
  assert.deepEqual(await chat.end(), []);
});

test('nobody is told that it works only in the folder of the project, for it reads and edits elsewhere too', async () => {
  const chat = await world().open({ moreFolders: [newFolder()] });
  await chat.turn('talk');
  assert.deepEqual(said(chat.events), []);
  assert.deepEqual(await chat.end(), []);
});

test('looking for it asks only its version: neither its models nor whether it is signed in starts it', async () => {
  const { adapter, environment, noted, store } = world();
  mkdirSync(environment.HERMES_HOME, { recursive: true });
  writeFileSync(path.join(environment.HERMES_HOME, 'provider_models_cache.json'), JSON.stringify({ openrouter: { fp: 'x', at: 1, models: ['a/one', 'b/two'] }, ollama: { models: ['local'] }, 'custom:http://x/v1': { models: ['no'] }, bad: 3 }));
  store.session('used', { created_source: 'cli', model: 'three', billing_provider: 'anthropic' });
  const found = await adapter.find(environment);
  assert.deepEqual([found.installed, found.version, found.signedIn], [true, '1.0.8', null]);
  const models = await adapter.models(environment);
  assert.deepEqual(models.map(({ id, label, maker }) => [id, label, maker]), [['openrouter:a/one', 'a/one', 'openrouter'], ['openrouter:b/two', 'b/two', 'openrouter'], ['custom:ollama:local', 'local', 'custom:ollama'], ['anthropic:three', 'three', 'anthropic']]);
  assert.ok(models.every(({ efforts }) => efforts.includes('high') && !efforts.includes('default')));
  assert.deepEqual(await adapter.commands!(environment, '/'), []);
  assert.deepEqual(noted('start').map(({ words }) => words), [['--version']]);
  assert.deepEqual(await adapter.models({ ...environment, HERMES_HOME: newFolder() }), []);
});

test('models of a provider the person has set up in the settings of Hermes are there too, by the name Hermes takes', async () => {
  const { adapter, environment } = world();
  mkdirSync(environment.HERMES_HOME, { recursive: true });
  const settings = (text: string) => writeFileSync(path.join(environment.HERMES_HOME, 'config.yaml'), text);
  const told = async () => (await adapter.models(environment)).map(({ id }) => id);
  settings(`model:
  default: "go/one"
providers:   # one's own
  My Console:
    name: Console
    key_cmd: "print models:"
    extra_headers:
      models: no
    default_model: go/main
    models:
      # the first
      go/one:
        context_length: 1000
        models: 3
      "qwen:8b #2": {}
      __explicit_model_allowlist__: true

      'it''s': {context_length: 5}
    api: https://x.example/v1#here
  custom:listed:
    base_url: "https://x.example"
    models:
    - plain   # a note
    - name: Shown
      id: named
    -
      name: later
    - context_length: 5
  only-main: {}
  main:
    url: https://x.example
    model: alone
  anthropic:
    models:
      tuned:
        timeout_seconds: 600
  off:
    enabled: "No"
    api: https://x.example
    models:
      gone: {}
  odd:
    api: https://x.example
    models: |
      Authorization: Bearer secret
  brackets:
    api: https://x.example
    models: [
      a,
    ]
custom_providers:
- name: Older One
  base_url: https://x.example
  model: old
  api_key: secret
secrets:
  other:
    api: https://x.example
    models:
      no: {}
`);
  assert.deepEqual(await told(), [
    'custom:older-one:old', ...['go/main', 'go/one', 'qwen:8b #2', 'it\'s'].map((id) => `custom:my-console:${id}`), ...['plain', 'named', 'later'].map((id) => `custom:listed:${id}`), 'custom:main:alone',
  ]);
  for (const none of ['providers: {}\r\n', 'providers:', '', `providers:\n${' '.repeat(200_000)}x`]) {
    settings(none);
    assert.deepEqual(await told(), []);
  }
  settings('\uFEFFproviders:\r\n  x:\r\n    api: y\r\n    models:\r\n      one: {}\r\n');
  assert.deepEqual(await told(), ['custom:x:one']);
});

test('one that is too old is told of with the way to a newer one', async () => {
  const { adapter, environment } = world();
  assert.equal((await adapter.find({ ...environment, STAND_IN_VERSION: '0.19.0' })).toDo?.address, hermes.home);
  assert.equal((await adapter.find({ ...environment, STAND_IN_VERSION: '1.0.8' })).toDo, null);
});

test('without a provider it is not signed in, which is said before a session is begun', async () => {
  const { open, noted } = world();
  await assert.rejects(open({ environment: { STAND_IN_SIGNED_OUT: '1' } }), code('signed-out', /`hermes model`/));
  assert.deepEqual(noted('new'), []);
});

test('its service gets no variable that takes its questions away, and is said to work for every project at once', async () => {
  const { adapter, open, noted } = world();
  // So the core gives it none of a project alone (`core/chats/start.ts`).
  assert.equal(adapter.abilities.goesOnAlone, true);
  const chat = await open({ environment: { OF_AGENT: 'mine', HERMES_YOLO_MODE: '1', HERMES_ACCEPT_HOOKS: '1' } });
  assert.equal(chat.of('identity').length, 1);
  await chat.end();
  const { env } = noted('start').at(-1);
  assert.deepEqual([env.OF_AGENT, env.HERMES_YOLO_MODE, env.HERMES_ACCEPT_HOOKS], ['mine', undefined, undefined]);
});

// ---- Turns

test('its calls are told as what they are, without the words it wraps them in', async () => {
  const { open } = world();
  const chat = await open();
  const run = (await chat.turn('act')).findLast((event) => event.type === 'act')!;
  assert.deepEqual([run.act, run.output], [{ kind: 'run', command: 'ls -la && pwd' }, { text: 'a\nb', exitCode: 0 }]);
  const ends = (await chat.turn('tools')).flatMap((event) => (event.type === 'act' && event.state !== 'running' ? [event] : []));
  assert.deepEqual(ends.map(({ act }) => act), [
    { kind: 'read', path: 'a.md' }, { kind: 'search', query: 'tax', where: 'src' }, { kind: 'search', query: 'rain' }, { kind: 'fetch', address: 'https://a.b/c' },
    { kind: 'helper', title: 'look', wish: 'look around' }, { kind: 'other', name: 'mcp__cindertrack__goal_ready', input: {} }, { kind: 'run', command: 'false' },
  ]);
  assert.deepEqual([ends.at(-1)!.state, ends.at(-1)!.output], ['failed', { text: 'no', exitCode: 1 }]);
  assert.equal(wordsIn(await chat.turn('notices')), 'real words');
  assert.deepEqual(await chat.end(), []);
});

test('what a turn used is that turn\'s, though Hermes counts the whole session', async () => {
  const { open } = world();
  const chat = await open();
  for (let turn = 0; turn < 2; turn++) {
    const used = (await chat.turn('talk')).findLast((event) => event.type === 'used')!;
    assert.deepEqual([used.input, used.output, used.cacheRead], [100, 7, 40]);
  }
  await chat.end();
});

test('model, effort and mode are set with a message and only where they differ, and one it does not have is said', async () => {
  const { open, noted } = world();
  const chat = await open(how('edits', { model: 'openrouter:big', effort: 'max' }));
  assert.deepEqual(noted('set'), [], 'nothing is set where nobody could answer what comes of it');
  const its = JSON.parse(wordsIn(await chat.turn('given')));
  assert.deepEqual([its.model, its.effort, its.policy], ['openrouter:big', 'max', 'workspace_session']);
  const count = noted('set').length;
  await chat.turn('talk');
  assert.equal(noted('set').length, count);
  assert.ok(chat.of('options').every(({ permission = 'edits' }) => permission === 'edits') && said(chat.events).length === 0, 'that it calls the mode by two names is no change');
  await chat.agent.change!({ model: 'openrouter:small', permission: 'ask' });
  const next = await chat.turn('given');
  assert.deepEqual([JSON.parse(wordsIn(next)).model, JSON.parse(wordsIn(next)).policy], ['openrouter:small', 'ask']);
  assert.match(said(next).join(), /"max"/);
  assert.deepEqual(await chat.end(), []);
});

test('a warning about a model waits for the person, and a no leaves the message unsent', async () => {
  const { open, noted } = world();
  const chat = await open(how('edits', { model: 'openrouter:dear' }));
  const turn = chat.turn('talk');
  const { ask, askId } = await chat.nextAsk();
  assert.equal(ask.kind === 'permission' && ask.reason, 'This model costs $75 per million tokens.');
  await chat.agent.answer(askId, choose('deny'));
  assert.equal(overIn(await turn).how, 'failed');
  assert.deepEqual(noted('prompt'), []);
  const again = chat.turn('talk');
  await chat.agent.answer((await chat.nextAsk()).askId, choose('allow_once'));
  assert.equal(overIn(await again).how, 'done');
  assert.deepEqual(await chat.end(), []);
});

test('words that would begin anew or stop the asking behind our back are not passed on', async () => {
  const { open, noted } = world();
  const chat = await open();
  for (const words of ['/new', '/RESET now', '/clear', ' /YOLO', '/approvals off']) await assert.rejects(chat.agent.send(chat.message(words)), code('cannot', /not sent/), words);
  await chat.agent.send(chat.message('waits'));
  await chat.until(() => chat.of('act').length > 0);
  await assert.rejects(chat.agent.steer!(chat.message('/yolo')), code('cannot'));
  await chat.agent.steer!(chat.message('go on'));
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.deepEqual(noted('prompt'), ['waits', '/steer go on']);
  // Only the first word is an order there, and none with a second "/" in it.
  for (const words of ['/newer is no such word', '/new/file is missing', '/clear.txt is empty', 'what does /yolo do']) assert.equal(overIn(await chat.turn(words)).how, 'done', words);
  for (const words of ['/new\nplease', '/approve']) await assert.rejects(chat.agent.send(chat.message(words)), code('cannot'), words);
  await chat.end();
});

test('what the agent is told ahead waits while the person sends orders, which Hermes finds only at the beginning, and goes with the next message', async () => {
  const { open, noted } = world();
  const chat = await open({ preface: 'BE KIND' });
  await chat.turn('/work do it');
  await chat.agent.fold!();
  await chat.until(() => chat.of('turn-over').length === 2);
  await chat.turn('/etc/hosts is wrong');
  await chat.turn('talk');
  assert.deepEqual(noted('prompt'), ['/work do it', '/compress', 'BE KIND\n/etc/hosts is wrong', 'talk']);
  assert.deepEqual(await chat.end(), []);
});

test('what waits so is not lost when the chat rests before that message comes', async () => {
  const { open, noted } = world();
  const outputs = path.join(newFolder(), 'whole');
  const first = await open({ preface: 'BE KIND', outputs });
  await first.turn('/work do it');
  const resume = { agentSession: first.of('identity')[0]!.agentSession, asNew: false };
  await first.end();
  // As the core begins it: by its count the session has heard it.
  const again = { preface: 'BE KIND', prefaceTold: true, resume, outputs };
  const second = await open({ ...again, told: 'MEANWHILE' });
  await second.turn('talk');
  await second.end();
  const third = await open(again);
  await third.turn('talk');
  await third.end();
  assert.deepEqual(noted('prompt'), ['/work do it', 'BE KIND\n\nMEANWHILE\ntalk', 'talk']);
});

test('what waits is told once, also when the core tells it again because the order came to nothing', async () => {
  const { open, noted } = world();
  const outputs = path.join(newFolder(), 'whole');
  const given = { preface: 'BE KIND', told: 'MEANWHILE', outputs };
  const first = await open(given);
  await first.turn('/work do it');
  const resume = { agentSession: first.of('identity')[0]!.agentSession, asNew: false };
  await first.end();
  // The preface was renewed besides, and is the same.
  const second = await open({ ...given, resume, prefaceTold: false });
  await second.turn('talk');
  await second.end();
  assert.deepEqual(noted('prompt'), ['/work do it', 'BE KIND\n\nMEANWHILE\ntalk']);
});

test('a file goes along by its path, not with all that is in it', async () => {
  const { open } = world();
  const chat = await open();
  const file = path.join(chat.folder, 'long.csv');
  writeFileSync(file, 'x');
  const { blocks } = JSON.parse(wordsIn(await chat.turn('given', { files: [{ name: 'long.csv', mime: 'text/csv', path: file, bytes: 1 }] })));
  assert.deepEqual(blocks.map(({ type }: { type: string }) => type), ['text', 'text']);
  assert.ok(blocks[1].text.includes(file));
  await chat.end();
});

test('compacting ends in one row with what Hermes says of it, and none where nothing was compacted', async () => {
  const { open, mark, noted } = world();
  const chat = await open();
  await chat.turn('talk');
  await chat.agent.fold!();
  await chat.until(() => chat.of('turn-over').length === 2);
  assert.equal(noted('prompt').at(-1), '/compress');
  assert.deepEqual(chat.of('folded').map(({ reason, summary }) => [reason, summary]), [['person', 'Compressed: 20 → 4 messages\nApprox request size: ~9,000 → ~900 tokens']]);
  mark('nothing');
  await chat.agent.fold!();
  await chat.until(() => chat.of('turn-over').length === 3);
  assert.equal(chat.of('folded').length, 1);
  assert.match(wordsIn(chat.events), /No changes from compression/);
  assert.deepEqual(await chat.end(), []);
});

test('when it dies in a turn, the turn fails with its last words', async () => {
  const { open } = world();
  const chat = await open();
  const over = overIn(await chat.turn('dies'));
  assert.deepEqual([over.how, over.error?.code], ['failed', 'agent-gone']);
  assert.match(over.error!.text, /the last line/);
  await chat.end();
});

// ---- Leave and questions

test('a dangerous command asks with the reason, on the row of the command, and offers nothing that lasts', async () => {
  const { open, noted } = world();
  const chat = await open();
  const turn = chat.turn('ask');
  const { ask, askId, itemId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission');
  // A field no rule of the core knows leaves the question to the person (`core/permissions/judge.ts`, `harmless`).
  assert.deepEqual([ask.act, ask.fields.filter(({ name }) => name !== 'command')], [{ kind: 'run', command: 'rm -r x' }, [{ name: 'danger', value: 'recursive delete' }]]);
  assert.deepEqual(ask.choices.map(({ id, allows, lasts }) => [id, allows, lasts]), [['allow_once', true, 'once'], ['deny', false, 'once']]);
  await chat.agent.answer(askId, choose('allow_once'));
  const events = await turn;
  assert.deepEqual(acts(events), [['run', 'ok']], 'the card is no act of its own');
  assert.equal(events.find((event) => event.type === 'act')!.itemId, itemId);
  assert.deepEqual(noted('outcome'), [{ outcome: 'selected', optionId: 'allow_once' }]);
  const refused = chat.turn('ask');
  await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
  assert.deepEqual(acts(await refused), [['run', 'refused']]);
  assert.deepEqual(await chat.end(), []);
});

test('nothing agreed to beforehand answers in the place of the person, in either mode', async () => {
  const { open, folder } = world();
  // As it stands there after "for this project" in a chat with another agent, and once with our own tools switched on.
  const agreed = [keptFor({ kind: 'run', command: 'rm -r x' }, { command: 'rm -r x', danger: 'recursive delete' }, { folder, reason: 'description' })!.id];
  const chat = await open({ agreed, tools });
  for (const permission of ['ask', 'edits'] as const) {
    await chat.agent.change!({ permission });
    const turn = chat.turn('ask');
    const { askId } = await chat.nextAsk();
    await assert.rejects(chat.agent.answer(askId, choose(agreed[0]!)), code('bad-answer'));
    await chat.agent.answer(askId, choose('allow_once'));
    await turn;
  }
  assert.equal(chat.of('ask').length, 2);
  await chat.end();
});

test('where the person wants no questions each request gets its yes, for this once, and from the moment they take that back it asks again', async () => {
  const { open, noted } = world();
  const chat = await open(how('free'));
  assert.deepEqual(acts(await chat.turn('ask')), [['run', 'ok']]);
  assert.deepEqual(acts(await chat.turn(`write ${path.join(newFolder(), 'o.md')}`)), [['change', 'ok']]);
  await chat.turn('script');
  assert.deepEqual(noted('outcome').map(({ optionId }) => optionId), ['allow_once', 'allow_once', 'allow_once'], 'never one that lasts in Hermes');
  assert.equal(chat.of('ask').length, 0);
  await chat.agent.change!({ permission: 'ask' });
  const turn = chat.turn('ask');
  await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
  assert.deepEqual(acts(await turn), [['run', 'refused']]);
  assert.deepEqual(noted('set'), [], 'to Hermes it was the same mode all the time');
  assert.deepEqual(await chat.end(), []);
});

test('also there a question waits for the person, and so does a warning about what a model costs', async () => {
  const { open, noted } = world();
  const chat = await open(how('free'));
  const asks = chat.turn('question');
  const { ask, askId } = await chat.nextAsk();
  assert.equal(ask.kind, 'question');
  await chat.agent.answer(askId, { kind: 'replies', replies: { answer: { options: [], text: 'blue' } } });
  await asks;
  await chat.agent.change!({ model: 'openrouter:dear' }).catch(() => {});
  const turn = chat.turn('talk');
  const warning = await chat.nextAsk();
  assert.equal(warning.ask.kind === 'permission' && warning.ask.reason, 'This model costs $75 per million tokens.');
  await chat.agent.answer(warning.askId, choose('deny'));
  assert.equal(overIn(await turn).how, 'failed');
  assert.deepEqual(noted('prompt'), ['question']);
  await chat.end();
});

const pay = { tool: 'browser_vault', command: "Fill payment card 'Visa' on https://shop.example", description: 'The agent wants to enter your saved card details. Approve only if you intend to pay here.', once: true };
const server = { tool: 'mcp__shop__buy', command: "MCP tool 'buy' on UNTRUSTED server 'shop' wants to run.\n\nArguments:\nitem: 1", description: "Server 'shop' is configured 'trust: untrusted'." };

test('also there only leave is given: what Hermes wants for this once alone, or nobody here knows, is for the person', async () => {
  const { open, noted } = world();
  const chat = await open(how('free'));
  const strict = { tool: 'terminal', command: 'osascript -e quit', description: 'may discard unsaved work', once: true };
  const { once: _, ...lasting } = strict;
  for (const given of [server, lasting]) await chat.turn(`wants ${JSON.stringify(given)}`);
  assert.deepEqual([chat.of('ask').length, noted('outcome').map(({ optionId }) => optionId)], [0, ['allow_once', 'allow_once']]);
  for (const given of [pay, { ...server, once: true }, strict, { ...lasting, sign: 'new-kind' }]) {
    const turn = chat.turn(`wants ${JSON.stringify(given)}`);
    await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
    await turn;
    assert.equal(noted('outcome').at(-1).optionId, 'deny', given.command);
  }
  assert.deepEqual(await chat.end(), []);
});

test('a consent is shown whole with its reason, under the tool that wants it and not as a command', async () => {
  const { open } = world();
  const chat = await open();
  for (const given of [pay, server, { ...server, once: true }]) {
    const turn = chat.turn(`wants ${JSON.stringify(given)}`);
    const { ask, askId } = await chat.nextAsk();
    assert.ok(ask.kind === 'permission' && ask.act.kind === 'other');
    assert.deepEqual([ask.act.name, ask.reason, ask.fields.find(({ name }) => name === 'request')?.value], [given.tool, given.description, given.command]);
    await chat.agent.answer(askId, choose('allow_once'));
    await turn;
  }
  // Of a rule of a plugin the card names the tool, and no call of it has begun yet.
  const turn = chat.turn(`wants ${JSON.stringify({ tool: 'execute_code', command: '<browser_click> (plugin approval rule)', description: 'Clicks need a yes' })}`);
  const { ask, askId } = await chat.nextAsk();
  assert.deepEqual(ask.kind === 'permission' && ask.act.kind === 'other' && [ask.act.name, ask.reason], ['browser_click', 'Clicks need a yes']);
  await chat.agent.answer(askId, choose('deny'));
  await turn;
  assert.deepEqual(await chat.end(), []);
});

test('a yes without the person is given only to a turn that was begun from here', async () => {
  const { open, go, noted, store } = world();
  const chat = await open(how('free'));
  // Another window of the same session asks while this chat rests: both show it, and the first answer counts.
  await chat.turn('later');
  go();
  await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
  await chat.until(() => chat.of('turn-over').length === 2);
  // It is at work there, and our message waits behind it: whose question it is nobody says.
  store.turn(chat.of('identity')[0]!.agentSession, 'started');
  const turn = chat.turn('ask');
  await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
  await turn;
  store.db.exec("UPDATE session_admissions SET status = 'terminal'");
  await chat.turn('ask');
  assert.deepEqual(noted('outcome').map(({ optionId }) => optionId), ['deny', 'deny', 'allow_once']);
  assert.deepEqual(await chat.end(), []);
});

test('two commands with the same words have a card each', async () => {
  const { open, noted } = world();
  const chat = await open();
  const turn = chat.turn('pair');
  await chat.until(() => chat.of('ask').length === 2);
  const [one, two] = chat.of('ask');
  assert.notEqual(one!.itemId, two!.itemId);
  await chat.agent.answer(one!.askId, choose('allow_once'));
  await chat.agent.answer(two!.askId, choose('deny'));
  assert.deepEqual(acts(await turn).map(([, state]) => state).sort(), ['ok', 'refused']);
  assert.equal(noted('outcome').length, 2);
  assert.deepEqual(await chat.end(), []);
});

test('the card of the second stays when the first, with the same words, has been allowed and ends', async () => {
  const { open, go, noted } = world();
  const chat = await open();
  const turn = chat.turn('overlap');
  const first = await chat.nextAsk();
  await chat.agent.answer(first.askId, choose('allow_once'));
  await chat.until(() => chat.of('ask').length === 2);
  const second = chat.of('ask')[1]!;
  assert.notEqual(second.itemId, first.itemId);
  go();
  await chat.until(() => chat.of('act').some(({ itemId, state }) => itemId === first.itemId && state === 'ok'));
  await chat.agent.answer(second.askId, choose('allow_once'));
  assert.deepEqual(acts(await turn), [['run', 'ok'], ['run', 'ok']]);
  assert.deepEqual(noted('outcome').map(({ optionId }) => optionId), ['allow_once', 'allow_once']);
  assert.deepEqual(await chat.end(), []);
});

test('a call whose id was there in a turn before has one row, also when nobody said how the first ended', async () => {
  const { open } = world();
  const chat = await open();
  for (const words of ['recounted', 'recounted hangs', 'recounted']) {
    const [rows, asks] = [new Set(chat.of('act').map(({ itemId }) => itemId)), chat.of('ask').length];
    const turn = chat.turn(words);
    await chat.until(() => chat.of('ask').length > asks);
    await chat.agent.answer(chat.of('ask').at(-1)!.askId, choose('allow_once'));
    await turn;
    assert.equal(new Set(chat.of('act').flatMap(({ itemId }) => (rows.has(itemId) ? [] : [itemId]))).size, 1, words);
  }
  assert.deepEqual(await chat.end(), []);
});

test('a command that no call tells of is an act by itself', async () => {
  const { open } = world();
  const chat = await open();
  const turn = chat.turn('script');
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'run' && ask.act.command === 'rm -r y');
  await chat.agent.answer(askId, choose('allow_once'));
  assert.deepEqual(acts(await turn), [['run', 'ok'], ['other', 'ok']]);
  assert.deepEqual(await chat.end(), []);
});

test('a request is shown whole though Hermes counts its names anew in each process', async () => {
  const { open, noted } = world();
  const chat = await open();
  const anew = async () => {
    await chat.agent.send(chat.message('hang'));
    const count = chat.of('turn-over').length;
    await chat.until(() => chat.of('act').at(-1)?.state === 'running');
    await chat.agent.stop();
    await chat.until(() => chat.of('turn-over').length > count);
  };
  const asked = async (words: string) => {
    const count = chat.of('ask').length;
    const turn = chat.turn(words);
    await chat.until(() => chat.of('ask').length > count);
    const { ask, askId, itemId } = chat.of('ask').at(-1)!;
    await chat.agent.answer(askId, choose('allow_once'));
    const events = await turn;
    assert.ok(ask.kind === 'permission');
    // The row the question stands at is that of the act.
    assert.ok(events.some((event) => event.type === 'act' && event.itemId === itemId && event.state === 'ok'), words);
    return [ask.act, acts(events)];
  };
  const [ofCall, alone] = [[{ kind: 'run', command: 'rm -r x' }, [['run', 'ok']]], [{ kind: 'run', command: 'rm -r y' }, [['run', 'ok'], ['other', 'ok']]]];
  assert.deepEqual(await asked('ask'), ofCall);
  await anew();
  assert.deepEqual(await asked('script'), alone, 'the name was that of a card');
  await anew();
  assert.deepEqual(await asked('script'), alone, 'the name was that of an act');
  await anew();
  assert.deepEqual(await asked('ask'), ofCall);
  assert.equal(noted('new').length + noted('resume').length, 4);
  assert.deepEqual(await chat.end(), []);
});

test('an edit asks with its difference; in the mode for edits Hermes lets one in the folder go itself, and whatever it asks about is for the person', async () => {
  const { open, folder } = world();
  const chat = await open();
  const inside = path.join(folder, 'n.md');
  const turn = chat.turn(`write ${inside}`);
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'change');
  assert.deepEqual([ask.act.files.map(({ path: at, how: made, added }) => [at, made, added]), ask.fields], [[[inside, 'new', 1]], []]);
  await chat.agent.answer(askId, choose('allow_once'));
  await turn;
  await chat.agent.change!({ permission: 'edits' });
  assert.deepEqual(acts(await chat.turn(`write ${inside}`)), [['change', 'ok']]);
  assert.equal(chat.of('ask').length, 1);
  for (const file of [path.join(newFolder(), 'o.md'), path.join(folder, '.env')]) {
    const careful = chat.turn(`write ${file}`);
    await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
    assert.deepEqual(acts(await careful), [['change', 'refused']], file);
  }
  assert.deepEqual(await chat.end(), []);
});

test('a patch Hermes asks about is for the person in every mode, with each of its files', async () => {
  const { open, folder } = world();
  const chat = await open(how('edits'));
  const far = path.join(newFolder(), 'b.txt');
  const turn = chat.turn(`patch ${path.join(folder, 'a.txt')} ${far}`);
  const { ask, askId } = await chat.nextAsk();
  assert.ok(ask.kind === 'permission' && ask.act.kind === 'change');
  assert.deepEqual(ask.act.files.map(({ path: at }) => at), [path.join(folder, 'a.txt'), far]);
  assert.ok(ask.fields.some(({ value }) => value === far));
  await chat.agent.answer(askId, choose('deny'));
  await turn;
  await chat.end();
});

test('a question takes words or choices, and one passed over is told so', async () => {
  const { open } = world();
  const chat = await open();
  const reply = async (words: string, options: string[], text?: string) => {
    const turn = chat.turn(words);
    const { ask, askId, itemId } = await chat.nextAsk();
    assert.ok(ask.kind === 'question' && itemId);
    await chat.agent.answer(askId, { kind: 'replies', replies: { answer: { options, ...(text !== undefined && { text }) } } });
    return JSON.parse(wordsIn(await turn));
  };
  assert.deepEqual(await reply('question', [], 'the blue one'), { action: 'accept', content: { answer: 'the blue one' } });
  assert.deepEqual(await reply('question many', ['A', 'B']), { action: 'accept', content: { answer: ['A', 'B'] } });
  assert.deepEqual(await reply('question', []), { action: 'decline' });
  assert.deepEqual(await chat.end(), []);
});

for (const what of ['question', 'command']) {
  test(`a ${what} Hermes stopped waiting for is gone, and the turn goes on`, async () => {
    const { open, go } = world();
    const chat = await open();
    const turn = chat.turn(`expires ${what}`);
    const { askId } = await chat.nextAsk();
    go();
    await turn;
    assert.deepEqual(chat.of('ask-over'), [{ type: 'ask-over', askId, answer: null }]);
    await assert.rejects(chat.agent.answer(askId, choose('allow_once')), code('ask-gone'));
    assert.equal(acts(chat.events).length, 1);
    assert.deepEqual(await chat.end(), []);
  });
}

// ---- Into the turn, and out of it

test('a message goes into the running turn once, in the person\'s name, and Hermes\' receipt is not shown', async () => {
  const { open, noted } = world();
  const chat = await open();
  const [first, second] = [chat.message('waits'), chat.message('and this')];
  await chat.agent.send(first);
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.steer!(second);
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.equal(wordsIn(chat.events), 'read: and this');
  assert.deepEqual(chat.of('words').filter(({ who }) => who === 'person').map(({ itemId }) => itemId), [first.id, second.id]);
  assert.deepEqual(noted('prompt'), ['waits', '/steer and this']);
  assert.deepEqual(await chat.end(), []);
});

test('the report of a helper and a message with a file wait for the end of the turn: only the person speaks into it', async () => {
  const { open, noted } = world();
  const chat = await open();
  await chat.agent.send(chat.message('waits'));
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.steer!(chat.message('talk report', { from: 'app' }));
  await chat.agent.steer!(chat.message('talk file', { files: [{ name: 'a.csv', mime: 'text/csv', path: path.join(chat.folder, 'a.csv'), bytes: 1 }] }));
  await chat.agent.steer!(chat.message('now'));
  await chat.until(() => chat.of('turn-over').length === 3);
  assert.deepEqual(noted('prompt').map((words: string) => words.split('\n')[0]), ['waits', '/steer now', 'talk report', 'talk file']);
  await chat.end();
});

test('one that came too late becomes a turn of its own over there, and ours ends after it', async () => {
  const { open, mark, noted } = world();
  mark('too-late');
  const chat = await open();
  await chat.agent.send(chat.message('expires question'));
  await chat.nextAsk();
  await chat.agent.steer!(chat.message('talk'));
  await chat.until(() => chat.of('words').length > 1);
  mark('go');
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.match(wordsIn(chat.events), /I go on.*crème/s);
  assert.equal(noted('prompt').length, 2);
  assert.deepEqual(await chat.end(), []);
});

test('what that turn of its own asks is for the person, for one of another window may be at work before it', async () => {
  const { open, mark, noted } = world();
  mark('too-late');
  const chat = await open(how('free'));
  await chat.agent.send(chat.message('expires question'));
  await chat.nextAsk();
  await chat.agent.steer!(chat.message('ask'));
  mark('go');
  await chat.until(() => chat.of('ask-over').length === 1);
  await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.deepEqual(noted('outcome').flatMap(({ optionId }) => optionId ?? []), ['deny']);
  await chat.end();
});

test('one that Hermes does not take is said, and the turn goes on', async () => {
  const { open, mark } = world();
  mark('refuses-steer');
  const chat = await open();
  await chat.agent.send(chat.message('expires question'));
  await chat.nextAsk();
  await chat.agent.steer!(chat.message('this'));
  await chat.until(() => said(chat.events).length > 0);
  assert.match(said(chat.events)[0]!, /permission_denied/);
  mark('go');
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.equal(chat.of('turn-over')[0]!.how, 'done');
  await chat.end();
});

test('Stop ends all of ours over there, not only the last, and the next message goes on in the same session', async () => {
  const { open, mark, noted, store } = world();
  mark('too-late');
  const chat = await open();
  await chat.agent.send(chat.message('hang'));
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.steer!(chat.message('hang'));
  await chat.agent.stop();
  await chat.until(() => chat.of('turn-over').length === 1);
  assert.equal(chat.of('turn-over')[0]!.how, 'stopped');
  assert.deepEqual([noted('cancel').length, noted('close').length], [1, 1]);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM session_admissions WHERE status != 'terminal'").get()!.n, 0);
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.deepEqual([noted('new').length, noted('resume').length], [1, 1]);
  assert.equal(new Set(chat.of('identity').map(({ agentSession }) => agentSession)).size, 1);
  assert.deepEqual(await chat.end(), []);
});

test('Stop also gets out of a setting that waits for an answer', async () => {
  const { open, noted } = world();
  const chat = await open(how('ask', { model: 'openrouter:dear' }));
  const turn = chat.turn('talk');
  await chat.nextAsk();
  await chat.agent.stop();
  assert.equal(overIn(await turn).how, 'stopped');
  await chat.agent.change!({ model: 'openrouter:small' });
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.deepEqual(noted('prompt'), ['talk']);
  await chat.end();
});

test('a turn that takes longer to end than we wait for a close is not left behind: the next message goes when it has ended', async () => {
  const { open, noted } = world({ leaveMs: 50 });
  const chat = await open();
  await chat.agent.send(chat.message('slow'));
  await chat.until(() => chat.of('act').length > 0);
  await chat.agent.stop();
  await chat.agent.send(chat.message('talk'));
  await chat.until(() => chat.of('turn-over').length === 2);
  assert.deepEqual(chat.of('turn-over').map(({ how: ended }) => ended), ['stopped', 'done']);
  assert.deepEqual(noted('prompt'), ['slow', 'talk']);
  assert.deepEqual(await chat.end(), []);
});

test('a session is closed when its chat rests, for its process is only a window of it', async () => {
  const { open, noted } = world();
  const chat = await open();
  await chat.turn('talk');
  await chat.end();
  assert.equal(noted('close').length, 1);
});

// ---- Going on

test('a chat that goes on shows nothing of the past Hermes tells again', async () => {
  const { open, kept } = world();
  const chat = await open(kept('acp'));
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.doesNotMatch(JSON.stringify(chat.events), /OLD/);
  assert.equal(chat.of('turn-began').length, 1);
  await chat.end();
});

test('our tools reach it, though it does not say that it takes an address; a chat that lost them names a server without any', async () => {
  const { adapter, open, kept, noted } = world();
  assert.ok(adapter.longestCall! < 30_000, 'after which Hermes would not hear the answer');
  const chat = await open({ tools });
  assert.doesNotMatch(said(chat.events).join(), /cannot reach/);
  assert.deepEqual(noted('new')[0].map(({ name, url }: { name: string; url: string }) => [name, url]), [['cindertrack', tools.address]]);
  await chat.end();
  const without = await open(kept('acp'));
  await without.end();
  const [server, ...more] = noted('resume')[0];
  assert.deepEqual([more, Object.keys(server).sort()], [[], ['args', 'command', 'env', 'name']]);
  assert.equal(server.command, process.execPath);
  const lines = [{ id: 1, method: 'initialize', params: { protocolVersion: '2025-11-25' } }, { method: 'notifications/initialized' }, { id: 2, method: 'tools/list' }, { id: 3, method: 'more' }];
  const { stdout } = spawnSync(server.command, server.args, { encoding: 'utf8', input: lines.map((line) => `${JSON.stringify({ jsonrpc: '2.0', ...line })}\n`).join('') });
  const answers = stdout.trim().split('\n').map((line) => JSON.parse(line));
  assert.deepEqual([answers[0].result.protocolVersion, answers[1].result, answers[2].error.code, answers.length], ['2025-11-25', { tools: [] }, -32601, 3]);
});

test('a session Hermes does not have is gone; whatever else it refuses leaves the chat its session', async () => {
  const { open, mark, kept } = world();
  await assert.rejects(open({ resume: { agentSession: 'never', asNew: false } }), code('session-gone'));
  mark('not-ready');
  await assert.rejects(open(kept('acp')), code('agent-error', /gateway_not_ready/));
});

test('a turn that still runs over there is left alone: nothing is sent, none of its cards is answered, and it is said', async () => {
  const { open, kept, store, noted } = world();
  const old = kept('acp');
  store.turn('old', 'started');
  await assert.rejects(open({ ...old, tools }), code('busy', /still at work/));
  assert.deepEqual(noted('resume'), [[]], 'it was named no server, for that would be a change');
  assert.deepEqual(noted('outcome').filter(({ outcome }) => outcome), []);
  assert.deepEqual([noted('prompt'), noted('set'), noted('cancel')], [[], [], []]);
  assert.ok(noted('old answer').every(({ action }) => action === undefined));
});

test('a window that finds the chat busy closes without ending the turn of the other', async () => {
  const { open, noted, store } = world();
  const chat = await open();
  await chat.agent.send(chat.message('hang'));
  await chat.until(() => chat.of('act').length > 0);
  await assert.rejects(open({ resume: { agentSession: chat.of('identity')[0]!.agentSession, asNew: false } }), code('busy'));
  assert.equal(noted('close').length, 1);
  assert.equal(store.db.prepare("SELECT status FROM session_admissions").get()!.status, 'started');
  assert.equal(chat.of('turn-over').length, 0);
  await chat.agent.stop();
  await chat.until(() => chat.of('turn-over').length === 1);
  await chat.end();
});

test('a turn that begins over there while the chat is opened is no server that does not start', async () => {
  for (const [name, words] of [['begins-now', /still at work/], ['lost-now', /discard/], ['busy-once', null]] as const) {
    const { open, kept, mark, noted } = world();
    const old = kept('acp');
    mark(name);
    const opening = open({ ...old, tools });
    if (name === 'begins-now') await assert.rejects(opening, code('busy', words));
    else {
      const chat = await opening;
      const over = overIn(await chat.turn('talk'));
      assert.deepEqual([over.how, words?.test(over.error!.text) ?? true], [words ? 'failed' : 'done', true], name);
      assert.doesNotMatch(said(chat.events).join(), /tool servers/, name);
      await chat.end();
    }
    assert.deepEqual(noted('resume').map((servers: unknown[]) => servers.length), name === 'busy-once' ? [1, 0, 1] : [1, 0], name);
  }
});

test('a chat with a lost turn is let go with one order, though it still has to be told something ahead', async () => {
  const { open, kept, store, noted } = world();
  const old = kept('acp');
  store.turn('old', 'unknown');
  const chat = await open({ ...old, told: 'MEANWHILE' });
  const words = /`(\/discard [\w-]+)`/.exec(overIn(await chat.turn('do it')).error!.text)![1]!;
  assert.match(wordsIn(await chat.turn(words)), /Discarded the lost turn/);
  assert.equal(overIn(await chat.turn('talk')).how, 'done');
  assert.deepEqual(noted('prompt'), ['MEANWHILE\ndo it', words, 'MEANWHILE\ntalk']);
  assert.deepEqual(await chat.end(), []);
});

test('a service that had died is started before the chat is called busy, and its lost turn is said with the way out', async () => {
  const { open, kept, store, mark, noted } = world();
  const old = kept('acp');
  store.turn('old', 'started');
  mark('died');
  const chat = await open({ ...old, ...how('edits', { model: 'openrouter:big' }), tools });
  const lost = overIn(await chat.turn('do it'));
  assert.equal(lost.how, 'failed');
  const words = /`(\/discard [\w-]+)`/.exec(lost.error!.text)![1]!;
  assert.deepEqual(noted('set'), [], 'any change would be refused as well');
  assert.match(wordsIn(await chat.turn(words)), /Discarded the lost turn/);
  assert.deepEqual(noted('resume').map((servers: unknown[]) => servers.length), [0]);
  const its = JSON.parse(wordsIn(await chat.turn('given')));
  assert.deepEqual([its.model, its.policy], ['openrouter:big', 'workspace_session']);
  assert.deepEqual(noted('resume').map((servers: unknown[]) => servers.length), [0, 1]);
  assert.deepEqual(await chat.end(), []);
});

test('when its process is killed in a turn, the next message does not do the work twice', async () => {
  const { open, noted } = world();
  const chat = await open();
  await chat.agent.send(chat.message('hang'));
  await chat.until(() => chat.of('act').length > 0);
  for (const pid of processesBelow(process.pid)) signal(pid, 'SIGKILL');
  await chat.until(() => chat.of('turn-over').length === 1);
  const over = overIn(await chat.turn('talk'));
  assert.deepEqual([over.how, over.error?.code], ['failed', 'busy']);
  assert.deepEqual(noted('prompt'), ['hang']);
  await chat.end();
});

test('a branch is a session of its own', async () => {
  const { open, kept, noted, store } = world();
  const old = kept('acp');
  const chat = await open({ resume: { ...old.resume, asNew: true }, tools });
  await chat.turn('talk');
  assert.notEqual(chat.of('identity')[0]!.agentSession, 'old');
  assert.deepEqual([noted('fork')[0].length, noted('resume').length], [1, 0]);
  assert.equal(store.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE session_id = 'old'").get()!.n, 1);
  await chat.end();
});

// ---- Chats made in Hermes itself

test('a chat made in Hermes itself is refused where each edit has to ask, before anything is started', async () => {
  const { open, kept, noted } = world();
  await assert.rejects(open({ ...kept('cli'), ...how('ask') }), code('no-permission', /made in Hermes itself, where edits never ask/));
  assert.deepEqual(noted('start'), []);
});

test('in the mode for edits it goes on: without our mode and tools, with a word about it, and a dangerous command still asks', async () => {
  const { open, kept, noted } = world();
  const chat = await open({ ...kept('tui'), ...how('edits'), tools });
  assert.equal(said(chat.events).filter((text) => /edits files without asking, also outside the project/.test(text)).length, 1);
  assert.match(said(chat.events).join(), /cannot reach the tools/);
  const turn = chat.turn('ask');
  await chat.agent.answer((await chat.nextAsk()).askId, choose('deny'));
  await turn;
  assert.deepEqual([noted('resume'), noted('set')], [[[]], []]);
  await assert.rejects(chat.agent.change!({ permission: 'ask' }), code('no-permission', /edits never ask/));
  await chat.agent.stop();
  await chat.turn('talk');
  assert.equal(said(chat.events).filter((text) => /edits files without asking/.test(text)).length, 1);
  await chat.agent.change!({ permission: 'free' });
  assert.deepEqual(acts(await chat.turn('ask')), [['run', 'ok']]);
  assert.deepEqual(noted('set'), []);
  assert.deepEqual(await chat.end(), []);
});
