import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { claude } from '../../adapters/claude/index.ts';
import type { Adapter } from '../../adapters/contract.ts';
import { adapterOf } from '../../adapters/index.ts';
import { scriptedAdapter } from '../../adapters/testkit/scripted.ts';
import type { ReadSoFar } from '../../protocol/outside.ts';
import { FoundSchema } from '../../protocol/services.ts';
import { createOutside, skippedFolders } from '../chats/outside.ts';
import { until } from '../chats/tests/world.ts';
import { findRoutes } from '../find.ts';
import { createStats } from '../stats/stats.ts';
import { outsideWordsOn } from '../outside-words.ts';
import { openStore, type Store } from '../store/open.ts';

const opencode = await adapterOf('opencode');
const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
const day = 24 * 60 * 60_000;
const now = Date.parse('2026-12-25T12:00:00Z');

/** Lines as Claude writes them: what was asked, a tool with what it printed, and the answer. */
function sessionOf(id: string, at: number, asked: string, printed: string, answer: string): string {
  const line = (n: number, type: string, message: object, more: object = {}) => JSON.stringify({ parentUuid: n > 1 ? `${id}-${n - 1}` : null, isSidechain: false, type, uuid: `${id}-${n}`, timestamp: new Date(at + n * 1000).toISOString(), cwd: '/work/app', sessionId: id, entrypoint: 'cli', version: '2.1.358', message, ...more });
  return `${[
    line(1, 'user', { role: 'user', content: asked }),
    line(2, 'assistant', { id: 'm1', role: 'assistant', model: 'claude-x', content: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'cat x' } }], usage: { input_tokens: 1, output_tokens: 1 } }),
    line(3, 'user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: 't1', content: printed }] }),
    line(4, 'assistant', { id: 'm2', role: 'assistant', model: 'claude-x', content: [{ type: 'text', text: answer }], usage: { input_tokens: 1, output_tokens: 1 } }),
  ].join('\n')}\n`;
}

function world(t: TestContext) {
  const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-words-')));
  const folder = path.join(home, '.claude/projects/-work-app');
  mkdirSync(folder, { recursive: true });
  const file = path.join(home, 'store.db');
  const store = openStore(file);
  store.projects.add({ id: 'p', name: 'P', path: '/work/app', missing: false });
  store.settings.set('all', 'days-zone', 'UTC');
  const stats = createStats({ store, now: () => now, older: () => words.soFar(true) });
  const outside = createOutside({ store, adapters: [claude], brought: stats.count, environment: { HOME: home }, files: { keep: () => { throw new Error('To read words nothing is kept'); } }, language: () => 'en', now: Date.now });
  const open = (from: Store = store, isBusy = () => false, more: Adapter[] = []) => outsideWordsOn({ store: from, adapters: [...more, claude, { ...scriptedAdapter(), async *readOutside() {} }], environment: { HOME: home }, zone: () => 'UTC', now: () => now, onChange: outside.onChange, isBusy, waitMs: 5 });
  let words = open();
  t.after(async () => {
    await words.close();
    outside.close();
    store.close();
    rmSync(home, { recursive: true, force: true, maxRetries: 5 });
  });
  return {
    home, store, outside, stats, file, open,
    get words() { return words; },
    set words(next) { words = next; },
    session: (id: string, ago: number, ...said: [string, string, string]) => writeFileSync(path.join(folder, `${id}.jsonl`), sessionOf(id, now - ago, ...said)),
    append: (id: string, text: string) => appendFileSync(path.join(folder, `${id}.jsonl`), text),
    /** A chat of ours that came with its session alone. */
    put: (id: string, session: string, at: number, adapter = 'claude') => store.chats.add({ id, projectId: 'p', title: `Chat ${id}`, adapter, options, folder: '/work/app', createdAt: at, changedAt: at, agentSession: session }),
    find: async (asked: string, skip = 0) => FoundSchema.parse(((await findRoutes({ store, now: () => now, readSoFar: words.soFar })[0]!.run({ query: new URLSearchParams({ words: asked, skip: String(skip) }) } as never, {} as never)) as { body: unknown }).body),
  };
}

const numbers = ({ read, all, left }: ReadSoFar) => ({ read, all, left });

test('what was said in chats from outside is found by a program of its own: the words of both, nothing a tool printed', async (t) => {
  const w = world(t);
  w.session('moved', 30 * day, 'Where is the walrus?', 'pelican', 'In the zoo, dear walrus friend');
  w.session('theirs', 3 * day, 'Feed the walrus', 'pelican', 'Fed');
  w.put('ours', 'moved', now - 30 * day);
  await w.outside.look();
  assert.deepEqual(numbers(w.words.soFar()), { read: 0, all: 2, left: 0 });
  assert.deepEqual(numbers((await w.find('walrus')).reading!), { read: 0, all: 2, left: 0 });
  w.words.begin();
  await until('both are read', () => w.words.soFar().read === 2);

  const found = await w.find('walrus');
  assert.deepEqual(found.words.map(({ chatId, itemId, who, at, places }) => [chatId, itemId, who, at, places]), [
    ['ours', 'moved-4', 'agent', now - 30 * day + 4000, 2],
  ]);
  const first = async () => (await w.find('where walrus')).words.map(({ itemId }) => itemId);
  assert.deepEqual(await first(), ['words:moved-1']);
  assert.deepEqual(found.outside.map(({ adapter, id, title, who, places, piece }) => [adapter, id, title, who, places, piece.text.slice(...piece.marks[0]!)]), [['claude', 'theirs', 'Feed the walrus', 'person', 1, 'walrus']]);
  assert.deepEqual(await w.find('pelican').then(({ words, outside }) => [words, outside]), [[], []]);

  // Opened, it is found by its rows, once, and by the same names of them.
  const before = found.words.map(({ itemId }) => itemId);
  await w.outside.bring('ours');
  const opened = await w.find('walrus');
  assert.deepEqual([opened.words.map(({ itemId }) => itemId), opened.words[0]!.places, await first()], [before, 2, ['words:moved-1']]);
  assert.deepEqual(numbers(w.words.soFar()), { read: 1, all: 1, left: 0 });
});

test('a chat that was opened late is as old as it is, however new its rows are here', async (t) => {
  const w = world(t);
  w.session('old', 300 * day, 'The oldest narwhal', '', 'narwhal yes');
  w.put('late', 'old', now - 300 * day);
  // More new chats than one answer holds, each with the word.
  for (let n = 0; n < 40; n++) {
    w.store.chats.add({ id: `n${n}`, projectId: 'p', title: `n${n}`, adapter: 'scripted', options, folder: '/w', createdAt: now - day });
    w.store.beginRun(`n${n}`, 'r');
    w.store.foldEvents(`n${n}`, 0, [{ seq: 1, at: now - day, event: { type: 'turn-began', turnId: 't' } }, { seq: 2, at: now - day, event: { type: 'words', itemId: 'a', who: 'agent', full: 'narwhal' } }, { seq: 3, at: now - day, event: { type: 'turn-over', turnId: 't', how: 'done' } }]);
  }
  await w.outside.look();
  await w.outside.bring('late');
  const { words } = await w.find('narwhal');
  assert.deepEqual([words.length, words.some(({ chatId }) => chatId === 'late')], [30, false]);
});

test('a chat of ours that a program began is read too, though the list of those from outside has it not', async (t) => {
  const w = world(t);
  w.session('by-program', 2 * day, 'an axolotl', '', 'yes');
  const file = path.join(w.home, '.claude/projects/-work-app/by-program.jsonl');
  writeFileSync(file, readFileSync(file, 'utf8').replaceAll('"entrypoint":"cli"', '"entrypoint":"sdk-ts"'));
  w.put('ours', 'by-program', now - 2 * day);
  w.put('gone', 'no-such-session', now - 2 * day);
  await w.outside.look();
  assert.deepEqual(w.store.outside.list(), []);
  w.words.begin();
  await until('both were looked for', () => w.words.soFar().read + w.words.soFar().left === 2);
  assert.deepEqual([w.words.soFar().read, (await w.find('axolotl')).words.map(({ chatId }) => chatId)], [1, ['ours']]);
});

test('a chat of OpenCode, which only its own program can print, is read in the background too: its words and what it used', { skip: process.platform === 'win32' }, async (t) => {
  const w = world(t);
  const at = now - 3 * day;
  const printed = {
    info: { id: 'ses_1', location: { directory: '/work/app' } },
    messages: [
      { id: 'm1', time: { created: at }, type: 'user', text: 'Feed the wombat', files: [] },
      { id: 'm2', time: { created: at + 1000 }, type: 'assistant', model: { id: 'small', providerID: 'house' }, content: [{ type: 'text', text: 'The wombat is fed' }], tokens: { input: 20, output: 5, reasoning: 3, cache: { read: 100, write: 0 } } },
      { id: 'm3', time: { created: at + 2000 }, type: 'idle', outcome: 'succeeded' },
    ],
  };
  const bin = path.join(w.home, 'bin');
  mkdirSync(bin);
  writeFileSync(path.join(bin, 'printed.json'), JSON.stringify(printed));
  // Anything but the printing of a chat would be an agent that is started.
  writeFileSync(path.join(bin, 'opencode'), `#!/bin/sh\n[ "$1 $2 $3" = "session export ses_1" ] && exec cat '${bin}/printed.json'\necho "$*" >> '${bin}/else'\nexit 1\n`, { mode: 0o755 });
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  t.after(() => void (process.env.PATH = before));
  w.put('ours', 'ses_1', at, 'opencode');
  w.put('gone', 'ses_2', at, 'opencode');
  // Its folder is there, so the agent could be started to tell it: not for this.
  w.store.chats.change('gone', { folder: w.home });
  w.words = w.open(w.store, () => false, [opencode]);
  assert.deepEqual(numbers(w.words.soFar(true)), { read: 0, all: 2, left: 0 });
  w.words.begin();
  await until('both were looked for', () => w.words.soFar(true).read + w.words.soFar(true).left === 2);
  const found = await w.find('wombat');
  assert.deepEqual(found.words.map(({ chatId, places }) => [chatId, places]), [['ours', 2]]);
  const { total } = w.stats.of({ from: '2026-12-01', to: '2026-12-25' });
  assert.deepEqual([total.turns, total.input, total.cacheRead, total.output], [1, 20, 100, 8]);
  assert.equal(readFileSync(path.join(bin, 'else'), 'utf8').trim(), 'session export ses_2 --standalone');
});

test('of chats from outside too thirty are told at a time, until all were', async (t) => {
  const w = world(t);
  for (let n = 0; n < 40; n++) {
    w.store.outside.put({ adapter: 'claude', agentSession: `s${n}`, folder: '/x', title: `S ${n}`, named: false, file: `/x/${n}`, size: 1, createdAt: now - n * day, changedAt: now - n * day });
    w.store.outsideWords.add('claude', `s${n}`, ['a', 'b', 'c'].map((itemId) => ({ itemId, at: now - n * day, who: 'agent', text: 'a tapir' })));
  }
  const first = await w.find('tapir');
  const rest = await w.find('tapir', 30);
  assert.deepEqual([first.outside.length, first.moreOutside, rest.outside.length, rest.moreOutside], [30, true, 10, false]);
  assert.deepEqual([...first.outside, ...rest.outside].map(({ id, places }) => [id, places]), Array.from({ length: 40 }, (_, n) => [`s${n}`, 3]));
});

test('it goes on where a core has ended, reads again what has grown, and forgets what goes', async (t) => {
  const w = world(t);
  for (let n = 1; n <= 6; n++) w.session(`s${n}`, n * day, `quokka number ${n}`, '', 'yes');
  await w.outside.look();
  const order: string[] = [];
  const add = w.store.outsideWords.add;
  t.mock.method(w.store.outsideWords, 'add', (...given: Parameters<typeof add>) => {
    order.push(given[1]);
    add(...given);
    // In the middle, however fast the rest would be.
    if (order.length === 2) ended = w.words.close();
  });
  let ended: Promise<void> | undefined;
  w.words.begin();
  await until('some are read', () => ended);
  await ended;
  const before = w.words.soFar().read;
  assert.ok(before >= 1 && before < 6);
  w.words = w.open();
  w.words.begin();
  await until('all are read', () => w.words.soFar().read === 6);
  assert.deepEqual([...new Set(order)], ['s1', 's2', 's3', 's4', 's5', 's6'], 'the newest first');
  assert.ok(order.length <= 7, 'only the one that was cut off is read twice');

  w.append('s3', sessionOf('s3b', now - 3 * day + 60_000, 'and a capybara', '', 'no').replace('"parentUuid":null', '"parentUuid":"s3-4"').replaceAll('"sessionId":"s3b"', '"sessionId":"s3"'));
  await w.outside.look();
  for (let found = 0; found === 0; found = (await w.find('capybara')).outside.length) await new Promise((resolve) => setTimeout(resolve, 5));
  assert.equal((await w.find('quokka')).outside.length, 6);

  rmSync(path.join(w.home, '.claude/projects/-work-app/s1.jsonl'));
  await w.outside.look();
  assert.deepEqual((await w.find('quokka')).outside.map(({ id }) => id), ['s2', 's3', 's4', 's5', 's6']);
  w.store.settings.set('all', skippedFolders, ['/work']);
  assert.deepEqual([(await w.find('quokka')).outside, (await w.find('quokka')).reading], [[], undefined], 'a folder that is left out is left out here too');
  w.store.settings.set('all', skippedFolders, null);

  w.put('ours', 's2', now - 2 * day);
  assert.deepEqual((await w.find('quokka')).words.map(({ chatId }) => chatId), ['ours']);
  w.store.deleted.delete(['ours'], now);
  assert.deepEqual([(await w.find('quokka')).words, (await w.find('quokka')).outside.map(({ id }) => id)], [[], ['s3', 's4', 's5', 's6']], 'deleted for good, its words are gone too');
});

test('what cannot be read is counted and keeps nobody: too large, an agent that would have to be started, one that is being written', async (t) => {
  const w = world(t);
  w.session('fine', 2 * day, 'an okapi', '', 'yes');
  w.session('fresh', 60_000, 'an okapi just now', '', 'yes');
  w.session('huge', 5 * day, 'an okapi as large as a house', '', 'yes');
  await w.outside.look();
  w.put('asks', 'x', now - day, 'scripted');
  const huge = w.store.outside.get('claude', 'huge')!;
  const { ownTitle: _, readTo: __, ...row } = huge;
  w.store.outside.put({ ...row, size: 2_000_000_000 });
  w.words.begin();
  await until('one is read', () => w.words.soFar().read === 1);
  assert.deepEqual(w.words.soFar(), { read: 1, all: 4, left: 2, agents: [{ label: 'Scripted', count: 1 }], waits: false }, 'and why: one that only its agent could tell, one that is too large');
  assert.deepEqual((await w.find('okapi')).outside.map(({ id }) => id), ['fine']);
});

test('while the computer has enough to do nothing is read', async (t) => {
  const w = world(t);
  w.session('s1', 2 * day, 'an ibex', '', 'yes');
  await w.outside.look();
  let busy = true;
  let looked = 0;
  w.words = w.open(w.store, () => (looked++, busy));
  w.words.begin();
  await until('it looked a few times', () => looked > 3);
  assert.deepEqual([w.words.soFar().read, w.words.soFar().waits], [0, true]);
  busy = false;
  await until('it is read', () => w.words.soFar().read === 1);
  assert.equal(w.words.soFar().waits, false);
});

test('the same pass adds up what was used, by day and model: also once the chat is opened, and never twice', async (t) => {
  const w = world(t);
  w.session('moved', 30 * day, 'Where is the walrus?', 'pelican', 'In the zoo');
  w.session('older', 40 * day, 'And the seal?', 'pelican', 'Asleep');
  w.session('theirs', 3 * day, 'Feed the walrus', 'pelican', 'Fed');
  // A helper of its own has a file of its own, and another model.
  const helped = path.join(w.home, '.claude/projects/-work-app/older/subagents');
  mkdirSync(helped, { recursive: true });
  writeFileSync(path.join(helped, 'agent-one.meta.json'), JSON.stringify({ toolUseId: 'h1' }));
  writeFileSync(path.join(helped, 'agent-one.jsonl'), `${JSON.stringify({ type: 'assistant', uuid: 'x', isSidechain: true, agentId: 'one', timestamp: new Date(now - 40 * day + 5000).toISOString(), message: { id: 'mh', role: 'assistant', model: 'claude-small', content: [{ type: 'text', text: 'Looked' }], usage: { input_tokens: 100, output_tokens: 10 } } })}\n`);
  w.append('older', [
    { type: 'user', uuid: 'older-5', parentUuid: 'older-4', message: { role: 'user', content: 'Look closer' } },
    { type: 'assistant', uuid: 'older-6', parentUuid: 'older-5', message: { id: 'm3', role: 'assistant', model: 'claude-x', content: [{ type: 'tool_use', id: 'h1', name: 'Agent', input: { description: 'look', prompt: 'look' } }], usage: { input_tokens: 1, output_tokens: 1 } } },
    { type: 'user', uuid: 'older-7', parentUuid: 'older-6', toolUseResult: { status: 'completed', agentId: 'one' }, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: 'h1', content: 'Looked' }] } },
    { type: 'assistant', uuid: 'older-8', parentUuid: 'older-7', message: { id: 'm4', role: 'assistant', model: 'claude-x', content: [{ type: 'text', text: 'Asleep, really' }], usage: { input_tokens: 1, output_tokens: 1 } } },
  ].map((one, n) => `${JSON.stringify({ isSidechain: false, timestamp: new Date(now - 40 * day + (5 + n) * 1000).toISOString(), cwd: '/work/app', sessionId: 'older', ...one })}\n`).join(''));
  w.put('ours', 'moved', now - 30 * day);
  w.put('two', 'older', now - 40 * day);
  await w.outside.look();
  const date = (ago: number) => new Date(now - ago).toISOString().slice(0, 10);
  const of = () => w.stats.of({ from: date(60 * day), to: date(0) });
  assert.deepEqual([of().total.turns, numbers(of().older!)], [0, { read: 0, all: 2, left: 0 }]);
  w.words.begin();
  await until('all are read', () => w.words.soFar().read === 3);

  const read = of();
  assert.deepEqual([read.total.turns, read.total.input, read.total.output, read.days.map(({ day: one }) => one)], [3, 106, 16, [date(40 * day), date(30 * day)]], 'the one that is not ours does not count');
  assert.deepEqual(read.models.map(({ adapter, model, turns }) => [adapter, model, turns]), [['claude', 'claude-x', 3]]);
  assert.deepEqual([read.projects.map(({ projectId, turns }) => [projectId, turns]), read.chats.map(({ chatId }) => chatId).sort()], [[['p', 3]], ['ours', 'two']]);
  assert.deepEqual(numbers(read.older!), { read: 2, all: 2, left: 0 });

  await w.outside.bring('ours');
  assert.deepEqual({ ...of(), older: null }, { ...read, older: null }, 'its rows tell the same as the reader did');
  assert.deepEqual(numbers(of().older!), { read: 1, all: 1, left: 0 });
  await w.outside.bring('two');
  assert.deepEqual({ ...of(), older: null }, { ...read, older: null });
  assert.equal(of().older, undefined);
  // Counted from here on like any other.
  w.stats.count('ours');
  assert.equal(of().total.turns, 3);
});
