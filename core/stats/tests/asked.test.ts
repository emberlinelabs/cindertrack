import assert from 'node:assert/strict';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';

import type { Act, Ask } from '../../../protocol/events.ts';
import { AskedSchema } from '../../../protocol/stats.ts';
import { world } from '../../goals/tests/help.ts';
import { askedOf, named } from '../asked.ts';

const minute = 60_000;
const permission = (act: Act): Ask => ({ kind: 'permission', act, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] });
const run = (command: string) => permission({ kind: 'run', command });
const yes = { kind: 'choice', choiceId: 'yes' } as const;

test('what came before the person is put together by how it begins, with how long agents waited; what no person saw is not in it', (t) => {
  const { store, addChat } = world(t);
  addChat('helper', 'ask', 'maker');
  let count = 0;
  const asks = (ask: Ask, at: number, answered: number | null, by = 'phone', chatId = 'maker') => {
    const id = `a${++count}`;
    store.asks.put(chatId, id, ask, at);
    if (answered !== null) store.asks.answer(chatId, id, yes, by, answered);
    return id;
  };
  asks(run('npm test'), 1 * minute, 3 * minute);
  asks(run('npm test -- a.ts'), 10 * minute, 11 * minute);
  asks(run('TOKEN=abc123 deploy --key secret'), 12 * minute, 13 * minute);
  asks(permission({ kind: 'change', files: [] }), 14 * minute, null);
  store.asks.close('maker', asks({ kind: 'question', questions: [] }, 20 * minute, null), 25 * minute);
  // Not theirs: the core's own yes, the agent of the parent, and another time.
  asks(run('ls'), 30 * minute, 30 * minute, 'CinderTrack');
  asks(run('ls'), 31 * minute, 32 * minute, 'the agent of "maker"', 'helper');
  asks(run('ls'), 90 * minute, 91 * minute);

  const all = AskedSchema.parse(askedOf(store, { from: 0, to: 60 * minute, projectId: null }));
  assert.deepEqual([all.count, all.waited, all.perGoal], [5, (2 + 1 + 1 + 5) * minute, null]);
  assert.deepEqual(all.most.map(({ what, kind, count: often, last, rule }) => [what, kind, often, last / minute, rule]), [
    ['npm test', 'run', 2, 10, true], ['', 'question', 1, 20, false], ['', 'change', 1, 14, false], ['TOKEN=… deploy …', 'run', 1, 12, false],
  ]);
  assert.doesNotMatch(JSON.stringify(all), /abc123|secret/);
  assert.equal(askedOf(store, { from: 0, to: 60 * minute, projectId: 'other' }).count, 0);
});

test('what the computer slept is no waiting, and neither is the time after an agent began by itself', (t) => {
  const { store } = world(t);
  store.beginRun('maker', 'run');
  store.foldEvents('maker', 0, [{ seq: 1, at: 0, event: { type: 'turn-began', turnId: 't' } }]);
  store.asks.put('maker', 'a', run('npm test'), 10 * minute);
  store.slept(20 * minute, 50 * minute);
  store.asks.answer('maker', 'a', yes, 'phone', 60 * minute);
  store.asks.put('maker', 'b', { kind: 'question', from: 'app', beginsAt: 70 * minute, questions: [] }, 60 * minute);
  store.asks.answer('maker', 'b', { kind: 'replies', replies: {} }, 'phone', 600 * minute);
  assert.equal(askedOf(store, { from: 0, to: 700 * minute, projectId: null }).waited, 30 * minute);
});

test('questions for each goal that landed: those of its chats and its own, once five have landed', async (t) => {
  const { goals, store, clock } = world(t);
  for (let one = 0; one < 5; one++) {
    const { id } = await goals.open({ chatId: 'maker', title: `Goal ${one}`, wish: 'x' });
    if (one < 2) {
      goals.ask(id, { text: 'Which?', options: ['A', 'B'] }, 'maker');
      goals.answer(id, 'A');
    }
    if (one === 0) store.asks.put('maker', 'a', run('npm test'), clock.now);
    await goals.prove(id, { kind: 'missing', text: 'No tests' }, 'maker');
    await goals.ready(id, 'maker');
    goals.landing(id);
    if (one === 4) assert.equal(askedOf(store, { from: 0, to: Infinity, projectId: null }).perGoal, null);
    goals.done(id);
    clock.now += minute;
  }
  const { count, perGoal, most } = askedOf(store, { from: 0, to: Number.MAX_SAFE_INTEGER, projectId: null });
  assert.deepEqual([count, perGoal, most.map(({ kind, count: often }) => [kind, often])], [3, 3 / 5, [['question', 2], ['run', 1]]]);
});

test('of a command stands only what a rule could be made of, and else its program', () => {
  const shown = (command: string) => named(command).what;
  assert.deepEqual(['npm run lint -- --fix', 'git push origin main', 'curl -H "Authorization: Bearer x" https://a.example', 'mysql -psecret', 'A=1 B=2', 'cd /home/me && make', '$(cat key)', ''].map(shown),
    ['npm run lint', 'git push', 'curl …', 'mysql', 'A=… B=… …', 'cd …', '…', '…']);
});

test('ten thousand questions are added up at once', (t) => {
  const { store, folder } = world(t);
  // Written past the store, which would make a row of the talk of each.
  const db = new DatabaseSync(path.join(folder, '../store.db'));
  const put = db.prepare(`INSERT INTO asks (chat_id, ask_id, ask, state, answer, answered_by, asked_at, answered_at) VALUES ('maker', ?, ?, 'answered', ?, 'phone', ?, ?)`);
  db.exec('BEGIN');
  for (let one = 0; one < 10_000; one++) put.run(`a${one}`, JSON.stringify(run(`npm run step-${one % 50}`)), JSON.stringify(yes), one, one + 5);
  db.exec('COMMIT');
  db.close();
  const began = performance.now();
  const { count } = askedOf(store, { from: 0, to: 1e9, projectId: null });
  t.diagnostic(`10,000 questions: ${(performance.now() - began).toFixed(1)} ms`);
  assert.equal(count, 10_000);
});
