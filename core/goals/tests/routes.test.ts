import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test, type TestContext } from 'node:test';

import { GoalSchema } from '../../../protocol/goals.ts';
import type { Asked } from '../../http.ts';
import type { Refusal } from '../../refusal.ts';
import { goalRoutes } from '../routes.ts';
import { world } from './help.ts';

function routed(t: TestContext) {
  const w = world(t);
  const routes = goalRoutes({ lately: () => ({ yes: 0, of: 0, alone: 0, back: 0 }), home: { of: async () => ({ ways: [] }), bring: async () => {} }, goals: w.goals, goal: async (id) => (w.store.goals.get(id) ? { ...(await w.goals.page(id)), lands: null, ignored: null, stuck: null, landed: null, takesBack: null } : null) });
  async function get(path: string, id: string, query: Record<string, string> = {}): Promise<any> {
    const route = routes.find((one) => one.path === path)!;
    const asked = { params: { id }, query: new URLSearchParams(query) } as unknown as Asked;
    return (await route.run(asked, null as never)).body;
  }
  return { ...w, get };
}
const refusedWith = (status: number) => (error: Refusal) => error.status === status;

test('a goal opened, and one that is not there', async (t) => {
  const { get, open, write, makes } = routed(t);
  const { id } = await open();
  makes('b.txt', 'new\n');
  write('theirs.txt', 'x\n');
  const goal = GoalSchema.parse(await get('/api/goals/:id', id));
  assert.deepEqual([goal.wish, goal.files], ['Make the list open faster', [{ path: 'b.txt', added: 1, removed: 0 }]]);
  assert.deepEqual(goal.apart.map(({ path, by, late }) => [path, by, late]), [['theirs.txt', [], false]]);
  await assert.rejects(get('/api/goals/:id', 'nobody'), refusedWith(404));
});

test('the difference of one file of a goal: changed, new, committed since, with odd names', async (t) => {
  const { get, open, write, folder } = routed(t);
  write('long.txt', Array.from({ length: 30 }, (_, n) => `line ${n + 1}\n`).join(''));
  execFileSync('git', ['-C', folder, 'add', '-A']);
  execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qm', 'long']);
  const { id } = await open();
  const changes = (path: string) => get('/api/goals/:id/changes', id, { path });

  write('long.txt', Array.from({ length: 30 }, (_, n) => (n === 19 ? 'other\n' : `line ${n + 1}\n`)).join(''));
  execFileSync('git', ['-C', folder, '-c', 'user.name=T', '-c', 'user.email=t@example.com', 'commit', '-qam', 'work']);
  const { hunks, ...rest } = await changes('long.txt');
  assert.deepEqual(rest, { left: 0, binary: false });
  assert.deepEqual([hunks.length, hunks[0].old, hunks[0].new], [1, 17, 17]);
  assert.deepEqual(hunks[0].lines, [' line 17', ' line 18', ' line 19', '-line 20', '+other', ' line 21', ' line 22', ' line 23']);

  write('café "a" *.txt', 'né\ntwo');
  assert.deepEqual((await changes('café "a" *.txt')).hunks, [{ old: 0, new: 1, heading: '', lines: ['+né', '+two', '\\'], cut: [] }]);
  write('picture.bin', '\0\u0001');
  assert.deepEqual(await changes('picture.bin'), { hunks: [], left: 0, binary: true });
  write('huge.txt', 'x\n'.repeat(12_000));
  const huge = await changes('huge.txt');
  assert.deepEqual([huge.hunks[0].lines.length, huge.left], [10_000, 2000]);
  await assert.rejects(changes('../store.db'), refusedWith(404));
  await assert.rejects(get('/api/goals/:id/changes', id), refusedWith(400));
});

test('what a chat may use, at which level, and what it has used with all its goals', async (t) => {
  const { get, settings, turns, open } = routed(t);
  settings.change('p', { level: 'balanced', caps: { goal: null, chat: 0.08 } });
  assert.deepEqual(await get('/api/chats/:id/goals', 'maker'), { level: 'balanced', used: 0, cap: 0.08 });
  await open();
  await open();
  turns.push({ chatId: 'maker', adapter: 'claude', model: null, from: 5, to: 10, used: { input: 0, cacheRead: 0, cacheWritten: 1_600_000, output: 0 } });
  assert.equal((await get('/api/chats/:id/goals', 'maker')).used, 0.01, 'two goals in one chat are not counted twice');
  await assert.rejects(get('/api/chats/:id/goals', 'nobody'), refusedWith(404));
});
