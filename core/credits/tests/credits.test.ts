// Chats that go on by key when the plan is used up: a core with real runners and the real `claude`, on a stand-in for its provider.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Asked } from '../../../adapters/claude/tests/stand-in.ts';
import { openWorld as openClaude } from '../../../adapters/claude/tests/world.ts';
import type { AgentOptions } from '../../../protocol/commands.ts';
import type { Credits } from '../../../protocol/credits.ts';
import type { Clock } from '../../chats/clock.ts';
import { openWorld, until, type World } from '../../chats/tests/world.ts';

const { environment, standIn, home: claudeHome } = await openClaude();
const key = 'sk-ant-api03-only-for-the-stand-in-wxyz';
const hour = 3_600_000;
const options: AgentOptions = { model: 'claude-sonnet-5-6', effort: null, permission: 'free', fast: false };
/** What each answer of the stand-in costs with this model. */
const usage = { input_tokens: 10_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1000 };
const price = (10_000 * 2 + 1000 * 10) / 1e6;
const near = (one: number, other: number) => Math.abs(one - other) < 1e-9;

async function open(t: TestContext, wish: { how: Credits['how']; bound: number } | null) {
  let shift = 0;
  let isUsedUp = true;
  const timers = new Set<{ time: number; work(): void }>();
  const clock: Clock = {
    now: () => Date.now() + shift,
    at(time, work) {
      const one = { time, work };
      timers.add(one);
      if (time <= clock.now()) setImmediate(() => { if (timers.delete(one)) work(); });
      return () => void timers.delete(one);
    },
  };
  const resetsAt = Math.floor(Date.now() / 1000) + 3600;
  const five = 'anthropic-ratelimit-unified-5h';
  const limits = { 'anthropic-ratelimit-unified-status': 'rejected', 'anthropic-ratelimit-unified-representative-claim': 'five_hour', 'anthropic-ratelimit-unified-reset': `${resetsAt}`, [`${five}-utilization`]: '1', [`${five}-reset`]: `${resetsAt}`, [`${five}-status`]: 'rejected' };
  const byKey: Asked[] = [];
  let then: ((asked: Asked) => Promise<void> | void) | null = null;
  standIn.keys.clear();
  standIn.keys.add(key);
  standIn.usage = usage;
  standIn.before = async (asked) => {
    for (const name of Object.keys(limits)) delete standIn.headers[name];
    if (asked.key !== null) {
      byKey.push(asked);
      if (!standIn.keys.has(asked.key)) return 401;
      return void (await then?.(asked));
    }
    if (!isUsedUp) return;
    Object.assign(standIn.headers, limits);
    return 429;
  };
  t.after(() => { standIn.before = null; });

  const w = await openWorld(t, {}, { environment: () => environment, clock });
  const route = async (method: string, where: string, body?: unknown) => {
    const url = new URL(where, 'http://core');
    const found = w.core.beside.routes.find((one) => one.method === method && one.path === url.pathname)!;
    return (await found.run({ query: url.searchParams, body } as never, {} as never)).body as Credits;
  };
  const credits = {
    get: () => route('GET', '/api/credits?agent=claude'),
    set: (part: object) => route('POST', '/api/credits', { agent: 'claude', ...part }),
    putKey: (one = key) => route('POST', '/api/credits/key', { agent: 'claude', key: one }),
    takeKey: () => route('DELETE', '/api/credits/key?agent=claude'),
  };
  if (wish) {
    await credits.putKey();
    await credits.set(wish);
  }
  return {
    w, credits, byKey, resetsAt: resetsAt * 1000,
    /** In the middle of each request by key. */
    during: (what: typeof then) => void (then = what),
    planIs: (state: 'back' | 'used up') => void (isUsedUp = state === 'used up'),
    async later(by: number) {
      shift += by;
      for (const one of [...timers]) if (one.time <= clock.now() && timers.delete(one)) one.work();
    },
    begin: (text: string) => w.begin(text, { adapter: 'claude', options }),
    /** A chat that goes by key already. */
    async byItself(): Promise<string> {
      const chatId = await w.begin('say: hello', { adapter: 'claude', options });
      await done(w, chatId);
      return chatId;
    },
  };
}
const openAsk = (w: World, chatId: string) => w.of(chatId, 'ask').find(({ body }) => body.state === 'open');
const asked = (w: World, chatId: string) => until('the question', () => openAsk(w, chatId));
const pick = (w: World, chatId: string, askId: string, option: string) => w.act({ type: 'answer', chatId, askId, answer: { kind: 'replies', replies: { go: { options: [option] } } } });
const done = (w: World, chatId: string, count = 1) => until(`${count} good turns`, () => w.of(chatId, 'turn').filter(({ body }) => body.how === 'done').length >= count && w.chat(chatId).runOver);
const saidBy = (w: World, chatId: string) => w.of(chatId, 'said').map(({ body }) => body.text).join('\n');

test('off until there is a key; the first choice is to ask, and by itself only with a bound', async (t) => {
  const { w, credits, begin } = await open(t, null);
  assert.deepEqual(await credits.get().then(({ how, key: shown, bound }) => ({ how, shown, bound })), { how: 'ask', shown: null, bound: { most: 10, isOwn: false } });
  const chatId = await begin('say: hello');
  await until('it waits for the plan', () => w.chat(chatId).goesOnAt !== null);
  assert.equal(w.of(chatId, 'ask').length, 0, 'without a key nothing is asked');

  await assert.rejects(credits.putKey('sk-ant-api03-of-nobody-at-all'), { code: 'cannot' });
  assert.equal((await credits.get()).key, null);
  assert.equal((await credits.putKey()).key, 'wxyz');
  await assert.rejects(credits.set({ how: 'self' }), { code: 'cannot' });
  await assert.rejects(credits.set({ given: 100, bound: 200 }), { code: 'cannot' });
  assert.deepEqual((await credits.set({ how: 'self', bound: 50, given: 100 })).bound, { most: 50, isOwn: true });
  assert.equal(fs.statSync(path.join(w.home, 'credits/claude.key')).mode & 0o777, 0o600);
});

test('the plan is used up in the middle of a turn: one is asked, says yes, and the chat goes on in its session by key until the plan is back', async (t) => {
  const { w, credits, byKey, begin, later, planIs, resetsAt } = await open(t, { how: 'ask', bound: 50 });
  planIs('back');
  const chatId = await begin(`run: echo first; touch '${path.join(claudeHome, 'began')}'\nsay: Whole`);
  await until('it is at work', () => w.of(chatId, 'act').length > 0);
  planIs('used up');
  const ask = await asked(w, chatId).catch(async () => assert.fail(JSON.stringify(w.rows(chatId))));
  const session = w.chat(chatId).agentSession;
  assert.ok(ask.body.ask.kind === 'question' && ask.body.ask.from === 'app');
  assert.match(ask.body.ask.questions[0]!.text, /back at .*\$0 of your bound of \$50 /s);
  assert.equal(w.line(chatId).state, 'asking');
  await w.restart();
  assert.ok(openAsk(w, chatId), 'it is still asked by the next core');
  assert.equal(byKey.length, 0, 'nothing was spent without a yes');

  await pick(w, chatId, ask.body.askId, 'yes');
  await pick(w, chatId, ask.body.askId, 'yes');
  await assert.rejects(pick(w, chatId, ask.body.askId, 'no'), { code: 'already-answered' });
  await done(w, chatId);
  assert.equal(w.chat(chatId).agentSession, session);
  assert.match(JSON.stringify(byKey[0]!.body.messages), /echo first/, 'it remembers');
  const turn = w.of(chatId, 'turn').at(-1)!;
  assert.equal(turn.body.byKey, true);
  assert.ok(near((await credits.get()).spent, byKey.length * price));
  assert.deepEqual((await credits.get()).chats, [{ id: chatId, waits: false }]);

  const before = byKey.length;
  await w.send(chatId, 'say: still by key');
  await done(w, chatId, 2);
  assert.ok(byKey.length > before);
  planIs('back');
  await later(resetsAt + 2 * 60_000 - Date.now());
  const paid = byKey.length;
  await w.send(chatId, 'say: by the plan');
  await until('the plan pays', () => w.said(chatId).at(-1) === 'by the plan' && w.of(chatId, 'turn').at(-1)!.body.how === 'done');
  assert.equal(byKey.length, paid);
  assert.match(saidBy(w, chatId), /The plan is back/);
  assert.deepEqual((await credits.get()).chats, []);
});

test('the bound holds with three chats at once', async (t) => {
  const { w, credits, byKey, byItself, during } = await open(t, { how: 'self', bound: 1 });
  standIn.usage = { ...usage, input_tokens: 100, output_tokens: 1 };
  const chats = await Promise.all([1, 2, 3].map(byItself));
  const before = (await credits.get()).spent;
  assert.ok(before < 0.01);
  const count = byKey.length;
  let atOnce = 0;
  let most = 0;
  during(async () => {
    most = Math.max(most, ++atOnce);
    const { spent, held } = await credits.get();
    assert.ok(spent + held <= 1 + 1e-9, `${spent} and ${held}`);
    atOnce--;
  });
  // Each of them would spend 0.60 $.
  standIn.usage = { ...usage, input_tokens: 45_000 };
  const each = (45_000 * 2 + 1000 * 10) / 1e6;
  const long = `${Array.from({ length: 5 }, (_, at) => `run: echo ${at}`).join('\n')}\nsay: end`;
  await Promise.all(chats.map((id) => w.send(id, long)));
  await until('the bound is reached and all have stopped', () => chats.every((id) => w.chat(id).turnId === null && w.chat(id).runOver && (w.store.credits.onOf(id) === null || w.said(id).at(-1) === 'end')));
  const { spent, held } = await credits.get();
  const answered = (byKey.length - count) * each;
  assert.ok(spent - before > answered - 1e-9, `nothing is left out: ${spent - before} for ${answered}`);
  assert.ok(spent <= 1 && spent > 0.3 && held === 0, `${spent}`);
  assert.equal(most, 1, 'near the bound one goes after the other');
  assert.ok(chats.some((id) => saidBy(w, id).includes('too little left')));
  assert.match(saidBy(w, chats[0]!), /The plan is used up. This chat goes on with credits/);
});

test('a core that is gone between the end of a turn and its counting counts it once, and what nobody told counts as the most', async (t) => {
  const { w, credits, byKey, begin, during } = await open(t, { how: 'self', bound: 50 });
  const isIn = Promise.withResolvers<void>();
  const goOn = Promise.withResolvers<void>();
  during(async () => { isIn.resolve(); await goOn.promise; });
  const chatId = await begin('say: without a core');
  await isIn.promise;
  await w.restart(async () => {
    goOn.resolve();
    const [run] = w.runs();
    await until('the turn is over', () => /"turn-over"[^\n]*"done"/.test(fs.readFileSync(path.join(w.home, 'run', run!, 'log.jsonl'), 'utf8')));
  });
  await done(w, chatId);
  assert.ok(near((await credits.get()).spent, byKey.length * price));
  await w.restart();
  assert.ok(near((await credits.get()).spent, byKey.length * price));

  // The runner is killed in the middle of an answer: what that one cost nobody will say.
  const told = (await credits.get()).spent;
  during(async () => { process.kill(-(await w.pidOf(chatId)), 'SIGKILL'); });
  await w.send(chatId, 'say: never');
  await until('its runner is gone', () => w.chat(chatId).runOver && w.of(chatId, 'turn').at(-1)!.body.how === 'lost');
  const { spent, held } = await credits.get();
  assert.ok(spent > told + 0.3 && held === 0, `the dearest step there is: ${spent - told}`);
});

test('Stop pressed while the last act of a used up share runs is a Stop: nothing goes on, nor is anything spent, until the person writes', async (t) => {
  const { w, byKey, byItself } = await open(t, { how: 'self', bound: 50 });
  const chatId = await byItself();
  // This one answer costs 20 dollars of the 25 that are kept for the run: too much for another, too little for the agent to end by itself.
  standIn.usage = { ...usage, output_tokens: 2_000_000 };
  t.after(() => { standIn.usage = usage; });
  await w.send(chatId, `run: while [ ! -e '${path.join(claudeHome, 'never')}' ]; do sleep 0.1; done\nsay: end`);
  await until('its share is used up', () => w.store.credits.of(chatId)?.capped);
  standIn.usage = usage;
  const count = byKey.length;
  await w.act({ type: 'stop', chatId });
  await until('it is over', () => w.chat(chatId).turnId === null && w.chat(chatId).runOver);
  assert.deepEqual([w.chat(chatId).queueHeld, w.of(chatId, 'turn').at(-1)!.body.how, byKey.length], [true, 'stopped', count]);
  await w.send(chatId, 'say: on');
  await done(w, chatId, 2);
});

test('a key that is taken back ends the turns that run by it after their step, and nothing has it any more', async (t) => {
  const { w, credits, byKey, byItself, during } = await open(t, { how: 'self', bound: 50 });
  const chatId = await byItself();
  const count = byKey.length;
  const before = (await credits.get()).spent;
  let isTaken = false;
  during(async () => {
    if (isTaken) return;
    isTaken = true;
    assert.equal((await credits.takeKey()).key, null);
    // An answer that comes before the stop would make it a step like any other.
    await until('the request is cut off', () => w.chat(chatId).turnId === null);
  });
  await w.send(chatId, 'run: echo one\nrun: echo two\nrun: echo three\nsay: end');
  await until('it has ended', () => isTaken && w.chat(chatId).turnId === null && w.chat(chatId).runOver);
  assert.ok(byKey.length - count <= 2, `the step that ran, and at most the next: ${byKey.length}`);
  assert.ok(!fs.existsSync(path.join(w.home, 'credits/claude.key')));
  assert.notEqual(w.chat(chatId).goesOnAt, null, 'it waits for the plan');
  assert.ok((await credits.putKey()).spent > before + 0.2, 'the same key again has spent what it has, and the request that was cut off counts');
});

test('a key the platform takes back, and credits that are used up there: it is said, and nothing more is tried', async (t) => {
  const { w, credits, byKey, begin } = await open(t, { how: 'self', bound: 50 });
  standIn.keys.clear();
  const chatId = await begin('say: refused');
  await until('it is told', () => saidBy(w, chatId).includes('does not take this API key'));
  assert.equal((await credits.get()).trouble, 'refused');
  const tries = byKey.length;
  await w.send(chatId, 'say: once more');
  await until('the plan refuses it', () => w.of(chatId, 'turn').at(-1)!.body.error?.code === 'limit' && w.of(chatId, 'turn').length >= 3);
  assert.equal(byKey.length, tries);
});

test('the plan is back in the middle of a turn by key: that turn ends as it began, the next one goes by the plan', async (t) => {
  const { w, byKey, byItself, during, later, planIs, resetsAt } = await open(t, { how: 'self', bound: 50 });
  const chatId = await byItself();
  const count = byKey.length;
  let isBack = false;
  during(async () => {
    if (isBack) return;
    isBack = true;
    planIs('back');
    await later(resetsAt + 2 * 60_000 - Date.now());
  });
  await w.send(chatId, 'run: echo one\nsay: end');
  await done(w, chatId, 2);
  const paid = byKey.length;
  assert.ok(paid >= count + 2, 'the turn was not torn in two');
  await w.send(chatId, 'say: by the plan');
  await until('the plan pays', () => w.said(chatId).at(-1) === 'by the plan');
  assert.equal(byKey.length, paid);
});

test('one is told once when the bound is nearly reached; on the day the credits end nothing more is spent, and a new day counts from nothing', async (t) => {
  const { w, credits, byKey, byItself, later } = await open(t, { how: 'self', bound: 5 });
  // A dollar and a little each.
  standIn.usage = { ...usage, output_tokens: 100_000 };
  const chatId = await byItself();
  const nearly = () => saidBy(w, chatId).split('nearly reached').length - 1;
  for (const [count, told] of [[2, 0], [3, 0], [4, 1]] as const) {
    await w.send(chatId, 'say: more');
    await done(w, chatId, count);
    assert.equal(nearly(), told, `after ${count}`);
  }
  standIn.usage = usage;
  const day = (days: number) => new Date(Date.now() + days * 24 * hour).toLocaleDateString('sv');
  await credits.set({ bound: 50, endsOn: day(1) });
  assert.equal((await credits.get()).isOver, false);
  await later(24 * hour);
  assert.equal((await credits.get()).isOver, true);
  const paid = byKey.length;
  await w.begin('say: too late', { adapter: 'claude', options });
  await until('the plan refuses it', () => w.store.chats.lines().every(({ id }) => w.chat(id).turnId === null) && w.store.chats.lines().length === 2);
  assert.equal(byKey.length, paid);
  assert.equal((await credits.set({ endsOn: day(40) })).spent, 0);
});

test('no key ever leaves the core: not when the agent prints it, not in a row, an answer, a file or the list of processes', async (t) => {
  const { w, credits, byItself, during } = await open(t, { how: 'self', bound: 50 });
  const chatId = await byItself();
  const file = path.join(w.home, 'credits/claude.key');
  let processes = '';
  during(() => void (processes ||= execFileSync('ps', process.platform === 'darwin' ? ['-Aww', '-E', '-o', 'command='] : ['axewwo', 'command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })));
  // Ours is closed to it. Where the person keeps the same key elsewhere, it can be read, and is not shown.
  await w.send(chatId, `run: cat '${file}'\nsay: end`);
  await done(w, chatId, 2);
  assert.match(JSON.stringify(w.rows(chatId)), /has been denied/);
  const other = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'key-')), 'mine');
  t.after(() => fs.rmSync(path.dirname(other), { recursive: true }));
  fs.writeFileSync(other, key);
  await w.send(chatId, `run: env; cat '${other}'\nsay: end`);
  await done(w, chatId, 3);
  assert.match(JSON.stringify(w.rows(chatId)), /…wxyz/);
  const seen = [JSON.stringify(w.rows(chatId)), JSON.stringify(await credits.get()), processes];
  const files = fs.readdirSync(w.home, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => path.join(one.parentPath, one.name)).filter((one) => one !== file);
  for (const one of files) if (fs.readFileSync(one).includes(key)) assert.fail(`${path.relative(w.home, one)} has it`);
  assert.ok(files.length > 3 && seen.every((text) => !text.includes(key)));
});
