import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { AwaySchema } from '../../protocol/stats.ts';
import type { AgentEvent, NumberedEvent } from '../../protocol/events.ts';
import { awayOn } from '../away.ts';
import type { Asked } from '../http.ts';
import { freshStore } from '../store/tests/help.ts';

const minute = 60_000;
const options = { model: null, effort: null, permission: 'ask' as const, fast: false };

function world(t: TestContext) {
  const store = freshStore(t);
  let now = 1_800_000_000_000;
  let told = 0;
  const begin = () => awayOn({ store, now: () => now, news: () => void told++ });
  let away = begin();
  const ask = (body: unknown, at: 0 | 1) => away.routes[at]!.run({ body } as unknown as Asked, null as never) as { body: unknown };
  const seqs = new Map<string, number>();
  return {
    store,
    pass: (minutes: number) => void (now += minutes * minute),
    isThere: () => away.isThere(),
    told: () => told,
    /** As after an update, or a kill. */
    anew: () => void (away = begin()),
    chat: (id: string, more: object = {}) => store.chats.add({ id, projectId: 'p', title: id, adapter: 'scripted', options, folder: '/nowhere', createdAt: 1, ...more }),
    tell(chatId: string, ...events: AgentEvent[]) {
      let seq = seqs.get(chatId) ?? 0;
      store.foldEvents(chatId, 0, events.map((event): NumberedEvent => ({ seq: ++seq, at: now, event })));
      seqs.set(chatId, seq);
    },
    lines: () => { const said = AwaySchema.parse(ask(null, 0).body); return said && said.lines.map(({ is, title, said: text }) => [is, title, text]); },
    period: () => AwaySchema.parse(ask(null, 0).body),
    seen: (to: number) => AwaySchema.parse(ask({ to }, 1).body),
  };
}
const turn = (id: string, how: 'done' | 'failed', words: string): AgentEvent[] => [{ type: 'turn-began', turnId: id }, { type: 'words', itemId: `w${id}`, who: 'agent', full: words }, { type: 'turn-over', turnId: id, how, ...(how === 'failed' && { error: { code: 'x', text: 'No answer' } }) }];

test('a short absence is none; after an hour it is told what ended, failed or asks, and what was there before is not', (t) => {
  const w = world(t);
  for (const id of ['before', 'good', 'bad', 'asks', 'quiet']) w.chat(id);
  w.chat('helps', { parentChatId: 'good' });
  w.tell('before', ...turn('t0', 'done', 'Old'));
  w.isThere();
  w.pass(30);
  w.isThere();
  assert.equal(w.period(), null);
  w.pass(20);
  w.tell('good', ...turn('t1', 'done', 'All **214** tests pass.\nMore'));
  w.tell('helps', ...turn('t2', 'done', 'I helped'));
  w.tell('quiet', { type: 'turn-began', turnId: 't5' }, { type: 'turn-over', turnId: 't5', how: 'stopped' });
  w.tell('bad', ...turn('t3', 'failed', 'Hm'));
  w.pass(50);
  w.tell('asks', { type: 'turn-began', turnId: 't4' }, { type: 'ask', askId: 'q', ask: { kind: 'question', questions: [{ id: 'a', text: 'Delete all six?', options: [], many: false, free: true }] } });
  w.pass(10);
  assert.equal(w.period(), null, 'nobody is back yet');
  w.isThere();
  assert.deepEqual(w.lines(), [['asks', 'asks', 'Delete all six?'], ['failed', 'bad', 'No answer'], ['stopped', 'quiet', null], ['done', 'good', 'All 214 tests pass.']]);
  assert.equal(w.told(), 1);
});

test('it stands until it was seen, also after a kill, and who leaves again without a look finds both absences', (t) => {
  const w = world(t);
  for (const id of ['one', 'two']) w.chat(id);
  w.isThere();
  w.pass(40);
  w.tell('one', ...turn('t1', 'done', 'One'));
  w.pass(40);
  w.anew();
  w.isThere();
  w.pass(5);
  w.isThere();
  w.anew();
  assert.deepEqual(w.lines(), [['done', 'one', 'One']]);
  w.pass(40);
  w.tell('two', ...turn('t2', 'done', 'Two'));
  w.pass(40);
  w.isThere();
  assert.deepEqual(w.lines(), [['done', 'two', 'Two'], ['done', 'one', 'One']]);
  const { to } = w.period()!;
  w.seen(to - 1);
  assert.deepEqual(w.lines(), [['done', 'two', 'Two']], 'one that came after what was seen stays');
  assert.equal(w.seen(to), null);
  assert.equal(w.period(), null);
});

test('between two absences somebody was there: what ended then is not told, nor is that time one of absence', (t) => {
  const w = world(t);
  for (const id of ['noon', 'there', 'night']) w.chat(id);
  const began = 1_800_000_000_000;
  w.isThere();
  w.pass(90);
  w.isThere();
  w.pass(30);
  w.isThere();
  w.tell('there', ...turn('t1', 'done', 'Seen by the person'));
  w.pass(30);
  w.isThere();
  w.pass(60);
  w.tell('night', ...turn('t2', 'done', 'Night'));
  w.pass(60);
  w.isThere();
  assert.deepEqual(w.lines(), [['done', 'night', 'Night']]);
  const { from, to, time } = w.period()!;
  assert.deepEqual([from - began, to - began, time], [150 * minute, 270 * minute, 120 * minute], 'the first one had nothing to tell');
});

test('a chat with two questions waits once; and a clock that was set back does not hide the next absence', (t) => {
  const w = world(t);
  w.chat('asks');
  w.isThere();
  w.pass(-5_000);
  w.isThere();
  w.pass(40);
  w.tell('asks', { type: 'turn-began', turnId: 't' }, ...['One?', 'Two?'].map((text): AgentEvent => ({ type: 'ask', askId: text, ask: { kind: 'question', questions: [{ id: 'a', text, options: [], many: false, free: true }] } })));
  w.pass(40);
  w.anew();
  w.isThere();
  assert.deepEqual(w.lines(), [['asks', 'asks', 'One?']]);
});

test('goals say what became of them, in the place of the chat that leads them', (t) => {
  const w = world(t);
  const goal = (id: string, state: 'ready' | 'done' | 'needs-you', at: number, more = {}) => w.store.goals.add({ id, projectId: 'p', leadChatId: id, title: `Goal ${id}`, wish: 'G', state, round: 1, question: null, capShare: null, usedShare: null, land: { how: 'merge', into: null, after: null }, folder: '/x', branch: null, base: null, cutFrom: null, createdAt: 1, changedAt: at, endedAt: null, ...more });
  w.isThere();
  w.pass(30);
  const at = 1_800_000_000_000 + 30 * minute;
  for (const id of ['r', 'l', 'n']) { w.chat(id); w.tell(id, ...turn(`t${id}`, 'done', 'Words')); }
  goal('r', 'ready', at);
  goal('l', 'done', at, { endedAt: at });
  goal('n', 'needs-you', at, { question: { id: 'q', text: 'Which one?' } });
  w.pass(40);
  w.isThere();
  assert.deepEqual(w.lines()!.sort(), [['asks', 'Goal n', 'Which one?'], ['landed', 'Goal l', null], ['ready', 'Goal r', null]].sort());
});

test('an absence in which nothing came of anything is not told', (t) => {
  const w = world(t);
  w.isThere();
  w.pass(200);
  w.isThere();
  assert.equal(w.period(), null);
});
