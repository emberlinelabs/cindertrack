import assert from 'node:assert/strict';
import { test } from 'node:test';

import { ByEffortSchema, CourseSchema } from '../../../protocol/stats.ts';
import { openStore } from '../../store/open.ts';
import { addChat } from '../../store/tests/help.ts';
import { createStats } from '../stats.ts';

const hour = 60 * 60_000;
const day = 24 * hour;
const noon = Date.UTC(2026, 11, 10, 12);

test('where the week of a meter leads, and what each effort used', (t) => {
  const store = openStore('');
  t.after(() => store.close());
  store.settings.set('all', 'days-zone', 'UTC');
  const stats = createStats({ store, now: () => noon });
  const resetsAt = noon + 3 * day;
  const from = resetsAt - 7 * day;
  const read = (at: number, share: number, ends: number) => store.planReadings.add('claude', [{ id: 'seven_day', share, resetsAt: ends, blocked: false }], at);
  read(from - hour, 0.9, from);
  assert.deepEqual(stats.course(), { meters: [] }, 'the week that was heard of is over');
  for (const [days, share] of [[0.5, 0.1], [2, 0.3], [4, 0.6]] as const) read(from + days * day, share, resetsAt);
  const { meters: [week, ...others] } = CourseSchema.parse(stats.course());
  assert.deepEqual([week!.adapter, week!.to, others], ['claude', resetsAt, []]);
  // 60 % in four days are 15 % a day: used up two days and sixteen hours later.
  assert.equal(week!.ahead!.share, 1);
  assert.ok(Math.abs(week!.ahead!.at - (noon + (8 / 3) * day)) < 1000);

  let n = 0;
  const turn = (chatId: string, at: number, output: number, effort: string) => {
    store.chats.change(chatId, { options: { ...store.chats.get(chatId)!.options, effort } });
    const { epoch, runnerSeq } = store.chats.get(chatId)!;
    const turnId = `t${++n}`;
    const events = [{ type: 'turn-began', turnId }, { type: 'used', input: 0, cacheRead: 0, cacheWritten: 0, output, model: 'claude-opus-5-6' }, { type: 'turn-over', turnId, how: 'done' }] as never[];
    store.inOne(() => {
      store.foldEvents(chatId, epoch, events.map((event, index) => ({ seq: runnerSeq + index + 1, at: at + index, event })));
      for (const event of events) stats.heard(chatId, event);
    });
  };
  addChat(store, 'a', { adapter: 'claude', model: 'claude-opus-5-6' });
  turn('a', noon - 20 * day, 1000, 'low');
  turn('a', noon - day, 3000, 'high');
  turn('a', noon, 500, 'low');
  const { efforts } = ByEffortSchema.parse(stats.byEffort({ from: '2026-12-07', to: '2026-12-13' }));
  assert.deepEqual(efforts.map(({ effort, turns, output }) => [effort, turns, output]), [['high', 1, 3000], ['low', 1, 500]]);
});
