// What one yes does: Node where none fits, then our app, over a line that may break. What the scripts do over there is in `ssh.test.ts`.
import assert from 'node:assert/strict';
import { readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import type { Machine } from '../../../protocol/machines.ts';
import { until } from '../../tests/house.ts';
import type { Nodes } from '../node.ts';
import { Trouble, type Master } from '../ssh.ts';
import { strangeMachine, type Plays } from './strange.ts';

const file = 'node-v24.1.0-linux-arm64.tar.gz';
const nodes: Nodes = { version: 'v24.1.0', sums: { [file]: 'a'.repeat(64) }, bytes: { [file]: 5 } };

interface Computer {
  node: string | null;
  ownNode: string | null;
  app: string | null;
  isRunning: boolean;
  libc: string;
  freeKb: number;
}
/** A computer with a home folder, a shell and nothing else. `breaks`: called before something is taken in; what it throws ends that. */
async function bareComputer(t: TestContext, { has = {}, breaks = () => {}, ...plays }: Plays & { has?: Partial<Computer>; breaks?(what: 'node' | 'app'): void } = {}) {
  const it: Computer = { node: null, ownNode: null, app: null, isRunning: false, libc: 'glibc 2.39', freeKb: 90e6, ...has };
  const took: string[] = [];
  const kept: (string | null)[] = [];
  const steps: string[] = [];
  let all: Awaited<ReturnType<typeof strangeMachine>> | undefined;
  const run: Master['run'] = async (script, { input } = {}) => {
    if (input) {
      const what = script.includes('mkdir -p .cindertrack/node') ? 'node' : 'app';
      for await (const piece of input) void piece;
      breaks(what);
      took.push(what);
      if (what === 'node') it.ownNode = '24.1.0';
      else it.app = '2.1.0';
      return 'ct-put yes\n';
    }
    if (script.includes('nohup')) it.isRunning = true;
    if (script.includes('mjs stop')) it.isRunning = false;
    const status = it.app && JSON.stringify(it.isRunning ? { running: true, version: it.app, address: 'http://127.0.0.1:3010' } : { running: false });
    return `ct-runs yes\nct-code {"code":"ABCD-EFGH"}\nct-node ${it.node ?? ''}\nct-own-node ${it.ownNode ?? ''}\nct-system Linux|aarch64|64|${it.libc}||\nct-free ${it.freeKb}\nct-own ${status ?? ''}\n`;
  };
  const pack = path.join('/tmp', `ct-pack-${process.pid}.tgz`);
  writeFileSync(pack, 'our app');
  const mine = (all = await strangeMachine(t, {
    run, ...plays,
    ports: {
      nodes, pack: () => ({ version: '2.1.0', file: async () => pack }),
      bringNode: async (build, its, told) => (writeFileSync(its, 'node!'), told(build.bytes)),
      keep: () => void kept.push(all?.kept.puts ?? null),
      told() {
        const { putting } = all?.machine.line() ?? {};
        if (putting && steps.at(-1) !== putting.step) steps.push(putting.step);
      },
      ...plays.ports,
    },
  }));
  const { machine } = mine;
  const comesTo = (state: Machine['state']) => until(() => machine.line().state === state).catch(() => assert.fail(`It is ${JSON.stringify(machine.line())}, not ${state}`));
  return { ...mine, it, took, steps, puts: () => mine.kept.puts, kept, comesTo };
}

test('a computer without a Node that fits is offered one with our app, and one yes brings both', async (t) => {
  const { machine, took, steps, folder, comesTo, puts } = await bareComputer(t, { has: { node: '18.20.4' } });
  const { state, offers, brings, there } = machine.line();
  assert.deepEqual([state, offers, brings, there?.node], ['no-app', '2.1.0', { node: '24.1.0', bytes: 5 }, '18.20.4']);
  assert.deepEqual(took, [], 'nothing is sent without a yes');
  machine.put();
  assert.equal(machine.line().state, 'putting');
  await comesTo('on');
  assert.deepEqual(took, ['node', 'app']);
  assert.deepEqual(steps, ['fetch-node', 'send-node', 'send-app', 'start']);
  assert.equal(machine.line().putting, null);
  assert.equal(puts(), null);
  assert.deepEqual(readdirSync(folder).filter((name) => name.endsWith('.node')), [], 'what was sent does not stay here');
});

test('a Node of the person that fits is enough', async (t) => {
  const { machine, took, comesTo } = await bareComputer(t, { has: { node: '26.0.0' } });
  assert.equal(machine.line().brings, null);
  machine.put();
  await comesTo('on');
  assert.deepEqual(took, ['app']);
});

test('the line breaks in the middle: it goes on from there by itself, without another question', async (t) => {
  let isBroken = false;
  const { machine, took, comesTo, puts, kept } = await bareComputer(t, {
    breaks(what) {
      if (what !== 'app' || isBroken) return;
      isBroken = true;
      throw new Trouble('away', 'Connection reset by peer');
    },
  });
  machine.put();
  assert.deepEqual(kept, ['2.1.0'], 'the yes is on disk before anything is done');
  await comesTo('away');
  assert.equal(puts(), '2.1.0');
  await machine.connect();
  await comesTo('on');
  assert.deepEqual(took, ['node', 'app']);
  assert.equal(puts(), null);
});

test('our core was killed in the middle: the next one goes on; a yes for another version counts for nothing', async (t) => {
  const { machine, took, puts } = await bareComputer(t, { kept: { puts: '2.1.0' } });
  assert.equal(machine.line().state, 'on');
  assert.deepEqual(took, ['node', 'app']);
  assert.equal(puts(), null);
  const other = await bareComputer(t, { kept: { puts: '2.0.9' } });
  assert.deepEqual([other.machine.line().state, other.took, other.puts()], ['no-app', [], null]);
  // It was all there already but for the last word.
  const done = await bareComputer(t, { kept: { puts: '2.1.0' }, has: { node: '26.0.0', app: '2.1.0', isRunning: true } });
  assert.deepEqual([done.machine.line().state, done.took, done.puts()], ['on', [], null]);
});

test('what fails says why, also when one looks later, and waits for a new yes', async (t) => {
  let isFull = true;
  const { machine, took, comesTo, puts } = await bareComputer(t, {
    breaks() {
      if (isFull) throw new Trouble('failed', 'cat: write error: No space left on device');
    },
  });
  machine.put();
  await comesTo('no-app');
  assert.match(machine.line().words, /No space left/);
  assert.equal(puts(), null);
  await machine.connect();
  assert.equal(machine.line().state, 'no-app');
  assert.match(machine.line().words, /No space left/);
  assert.deepEqual(took, []);
  isFull = false;
  machine.put();
  await comesTo('on');
  assert.equal(machine.line().words, '');
});

test('an update that fails leaves what runs there as it is, and says why', async (t) => {
  const { machine, it, comesTo } = await bareComputer(t, {
    has: { node: '26.0.0', app: '2.0.0', isRunning: true },
    breaks() {
      throw new Trouble('failed', 'It could not be unpacked.');
    },
  });
  machine.put();
  await comesTo('on');
  assert.equal(machine.line().words, 'It could not be unpacked.');
  assert.deepEqual([it.isRunning, it.app, machine.line().offers], [true, '2.0.0', '2.1.0']);
});

test('without room nothing is sent', async (t) => {
  const { machine, took, steps, comesTo } = await bareComputer(t, { has: { freeKb: 200_000 } });
  machine.put();
  await comesTo('no-app');
  assert.match(machine.line().words, /too little room.*205 MB.*400 MB/);
  assert.deepEqual([took, steps.includes('send-node')], [[], false]);
});

test('where no build runs that is said, with the system it is about', async (t) => {
  const { machine } = await bareComputer(t, { has: { libc: 'musl libc (aarch64)' } });
  const { state, noNode, words, offers, brings } = machine.line();
  assert.deepEqual([state, noNode, words, offers, brings], ['no-node', 'musl', 'Linux aarch64, musl libc (aarch64)', null, null]);
});

test('with an update of the app comes the newer Node, where ours is the one in use', async (t) => {
  const old = { app: '2.0.0', isRunning: true };
  const { machine, took, comesTo } = await bareComputer(t, { has: { ...old, ownNode: '24.0.0' } });
  assert.deepEqual([machine.line().state, machine.line().offers, machine.line().brings?.node], ['on', '2.1.0', '24.1.0']);
  machine.put();
  await comesTo('on');
  assert.deepEqual(took, ['node', 'app']);
  for (const has of [{ ...old, node: '26.0.0', ownNode: '24.0.0' }, { ...old, ownNode: '24.1.0' }, { ...old, ownNode: '24.0.0', libc: 'musl libc' }]) assert.equal((await bareComputer(t, { has })).machine.line().brings, null);
});
