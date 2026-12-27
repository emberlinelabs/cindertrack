import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import type { Check, Request } from '../../../protocol/git.ts';
import { openStore } from '../../store/open.ts';
import { watchOn, type Sight } from '../watch.ts';

const minute = 60_000;

test('a chat follows its request over a new core: not while its agent works, once for a commit, and the person hears the end', async (t) => {
  const store = openStore('');
  t.after(() => store.close());
  store.projects.add({ id: 'p', name: 'P', path: '/p', missing: false });
  store.chats.add({ id: 'c', projectId: 'p', title: 'Mend it', adapter: 'claude', folder: '/p', createdAt: 1, parentChatId: null, options: { model: null, effort: null, permission: 'ask', fast: false } });

  let time = 1000;
  const alarms = new Set<{ at: number; work: () => void }>();
  const clock = { now: () => time, at(at: number, work: () => void) { const one = { at, work }; alarms.add(one); return () => void alarms.delete(one); } };
  let sight: Sight | null = null;
  let looks = 0;
  const heard: string[] = [];
  /** What happens while the words for the agent are being got. */
  let meanwhile: () => unknown = () => {};
  const make = () => watchOn({
    store, clock,
    look: async () => { looks++; return sight; },
    async tell(_, what, { request }) {
      await meanwhile();
      return () => void heard.push(`${what} ${request.commit}`);
    },
    ended: (_, number, end) => void heard.push(`${number} ${end}`),
  });
  let watch = make();
  /** Lets so many minutes pass, one alarm after the other, each with all that follows from it. */
  async function pass(minutes: number): Promise<void> {
    for (const end = time + minutes * minute; ; ) {
      const next = [...alarms].sort((a, b) => a.at - b.at)[0];
      if (!next || next.at > end) return void (time = end);
      alarms.delete(next);
      time = Math.max(time, next.at);
      next.work();
      // It has asked, and either sets its next alarm or is over.
      while (alarms.size === 0 && watch.of('c')) await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }
  const see = (commit: string, state: Check['state'], part: Partial<Request> = {}) =>
    (sight = { request: { number: 7, state: 'open', address: '', title: '', draft: false, into: 'main', commit, review: null, checks: [{ name: 'test', state, address: null }], comments: [], mergeable: true, whenReady: false, ...part }, remarks: [] });
  let seq = 0;
  const tell = (event: AgentEvent) => store.foldEvents('c', 0, [{ seq: ++seq, at: time, event }]);

  see('a', 'failing');
  tell({ type: 'turn-began', turnId: 't1' });
  watch.begin('c', 7);
  await pass(5);
  assert.deepEqual([looks, heard], [0, []], 'GitHub is not asked while the agent works');
  tell({ type: 'turn-over', turnId: 't1', how: 'done' });
  await pass(2);
  assert.deepEqual([heard, watch.of('c')], [['checks a'], { number: 7, left: 4 }]);
  await pass(20);
  assert.deepEqual(heard, ['checks a'], 'a commit is told once');

  watch.close();
  alarms.clear();
  watch = make();
  watch.resume();
  see('b', 'failing');
  await pass(5);
  assert.deepEqual([heard, watch.of('c')], [['checks a', 'checks b'], { number: 7, left: 3 }]);
  sight = null;
  await pass(60);
  assert.equal(watch.of('c')?.left, 3, 'GitHub that does not answer ends nothing');
  see('c', 'passing');
  await pass(60);
  assert.deepEqual([heard.at(-1), watch.of('c'), alarms.size], ['7 green', null, 0]);

  see('d', 'failing');
  heard.length = 0;
  const beginsAnew = () => { watch.end('c'); time++; watch.begin('c', 8); };
  const isKilled = () => { watch.close(); alarms.clear(); watch = make(); watch.resume(); };
  for (const [what, number] of [[beginsAnew, 8], [() => { beginsAnew(); throw new Error('No'); }, 8], [isKilled, 7]] as const) {
    watch.begin('c', 7);
    meanwhile = () => { meanwhile = () => {}; what(); };
    await pass(10);
    assert.deepEqual([heard.splice(0), watch.of('c')], [['checks d'], { number, left: 4 }], 'told once, by the one that is followed now');
    watch.end('c');
  }

  watch.begin('c', 7);
  store.chats.change('c', { archivedAt: time });
  await pass(5);
  assert.deepEqual([heard, watch.of('c')], [[], null], 'one that was put away is let go without a word');
});
