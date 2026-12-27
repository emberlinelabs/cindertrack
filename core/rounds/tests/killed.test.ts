import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import { scriptedEnvironment } from '../../../adapters/testkit/scripted.ts';
import { endRunners } from '../../chats/tests/world.ts';
import { openStore } from '../../store/open.ts';
import type { Setup } from './core-child.ts';
import { daily, wish, withGit } from './help.ts';

/** A schedule that is due, in a data folder no core has worked with. */
function dueWorld(t: TestContext, ownFolder: boolean) {
  const root = mkdtempSync(path.join(tmpdir(), 'cindertrack-rounds-'));
  const [home, work] = [path.join(root, 'home'), path.join(root, 'work')];
  for (const folder of [home, work]) mkdirSync(folder);
  t.after(() => {
    endRunners(home);
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  const git = withGit(work);
  const open = () => openStore(path.join(home, 'cindertrack.db'));
  const store = open();
  store.projects.add({ id: 'p', name: 'P', path: work, missing: false });
  const at = Date.now();
  store.schedules.add({ ...wish({ begins: daily, checkFirst: 'true', ownFolder }), id: 's', nextAt: at - 1000, paused: null, countsFrom: at - 2000, secret: null, marks: null, trouble: null, refusals: {}, total: { runs: 0, share: null, tokens: 0 }, proposal: null, createdAt: at, changedAt: at });
  store.close();

  /** Whether the run came to its end in this core. */
  async function live(cut: string | null): Promise<boolean> {
    const environment = scriptedEnvironment(path.join(root, 'script.json'), {});
    const child = fork(path.join(import.meta.dirname, 'core-child.ts'), [JSON.stringify({ home, environment, cut } satisfies Setup)], { env: { ...process.env, CINDERTRACK_TEST_ADAPTERS: '1' }, stdio: 'inherit' });
    t.after(() => child.kill('SIGKILL'));
    child.once('message', () => child.kill('SIGKILL'));
    await once(child, 'exit');
    // The cut may have been the end itself.
    const left = open();
    const [run] = left.scheduleRuns.ofSchedule('s');
    left.close();
    return run?.state === 'over';
  }
  return { open, live, git };
}

for (const side of ['after', 'before'] as const) {
  test(`killed ${side} every step of a run, one after the other: it runs, once and only once`, { timeout: 180_000 }, async (t) => {
    const { open, live, git } = dueWorld(t, side === 'after');
    let cuts = 0;
    while (!(await live(`${side} ${cuts + 1}`))) assert.ok(++cuts < 20, 'it never ends');
    assert.ok(cuts >= 4, `only ${cuts} cuts`);
    if (side === 'after') assert.ok(git('branch', '--list', 'goal/*').split('\n').length <= 1, 'the folder of the core before is taken up');

    const store = open();
    t.after(() => store.close());
    const runs = store.scheduleRuns.ofSchedule('s');
    assert.deepEqual(runs.map(({ how, state }) => [how, state]), [['done', 'over']]);
    const chats = store.chats.lines();
    assert.deepEqual(chats.map(({ id }) => id), [runs[0]!.chatId]);
    const rows = store.olderRows(chats[0]!.id, Number.MAX_SAFE_INTEGER, 100).items;
    assert.deepEqual(rows.filter(({ kind }) => kind === 'turn').length, 1);
    assert.deepEqual(rows.flatMap(({ kind, body }) => (kind === 'words' ? [(body as { text: string }).text] : [])), ['work', 'work']);
    assert.equal(store.schedules.get('s')!.total.runs, 1);
    // What the cores that were killed had added up stands once too.
    const [day] = store.stats.byDay({ from: '2000-01-01', to: '2100-01-01', projectId: null });
    assert.equal(day!.turns, 1);
  });
}
