import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { Alone } from '../../../protocol/goals.ts';
import type { Workflow } from '../../../protocol/workflows.ts';
import { fill, handClock, until } from '../../chats/tests/world.ts';
import { commit, put, sh } from '../../git/tests/repositories.ts';
import { ready, works } from './ready.ts';
import { row } from './row.ts';

const rule: Alone = { read: false, lines: 200, files: 5, never: ['package.json'] };
const minute = 60_000;

/** A project that lets goals land without a press, and a clock that is put ahead by hand. */
async function letting(t: TestContext, made: Record<string, string>, its: { tests?: string; rule?: Partial<Alone>; ready?: boolean } = {}) {
  const hand = handClock();
  const r = await row(t, made, { tests: its.tests ?? 'true', landing: { alone: { ...rule, ...its.rule } }, more: { clock: hand.clock } });
  const looked = () => until('nothing is looked at any more', () => r.w.store.settings.ofName('toJudge').length === 0);
  await looked();
  /** Its minute goes by. */
  const wait = () => (hand.put(minute + 1), hand.ring());
  return { ...r, ...hand, wait, looked };
}

test('a proven goal lands a minute after it is ready, says so once, and is new until the person has seen it', async (t) => {
  const r = await letting(t, { one: 'echo 1 > one.txt' });
  const { state, landsAt } = r.line('one');
  assert.equal(state, 'ready');
  assert.ok(landsAt! > r.clock.now() && landsAt! <= r.clock.now() + minute);
  r.ring();
  assert.equal(r.line('one').state, 'ready', 'not before its minute is over');
  r.wait();
  const { state: now, landedAlone } = await r.settled('one');
  assert.deepEqual([now, landedAlone], ['done', true]);
  assert.equal(sh(r.folder, 'show', 'main:one.txt'), '1');
  assert.deepEqual(r.said('one'), ['Landed in main.', 'Nobody pressed: all that your project asks for was so.']);
  await r.w.act({ type: 'goal-seen', goalId: r.goals.one! });
  assert.equal(r.line('one').landedAlone, undefined);
  assert.deepEqual(r.w.core.lately('r', rule), { yes: 1, of: 1, alone: 1, back: 0 });
  await r.w.act({ type: 'goal-take-back', goalId: r.goals.one!, seen: (await r.w.core.goal(r.goals.one!))!.takesBack!.seen });
  await until('it is back', () => r.w.core.lately('r', rule).back === 1);
});

test('"not yet" keeps it, a press takes it at once, and without the rule nothing moves', async (t) => {
  const r = await letting(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt', three: 'echo 3 > three.txt' });
  await r.w.act({ type: 'goal-not-yet', goalId: r.goals.one! });
  await r.press('two');
  assert.equal((await r.settled('two')).landedAlone, undefined, 'the person pressed');
  r.w.core.settings.change('r', { landing: { how: 'merge', into: null, after: null } });
  r.wait();
  await until('it has left the line', () => r.line('three').landsAt === undefined && r.line('three').waitsToLand === undefined);
  assert.deepEqual([r.line('one').state, r.line('three').state], ['ready', 'ready']);
  // Ready while the rule was off: switching it on lands nothing that lies there.
  r.w.core.settings.change('r', { landing: { how: 'merge', into: null, after: null, alone: rule } });
  await r.w.restart();
  await r.looked();
  assert.deepEqual([r.line('one').landsAt, r.line('three').landsAt], [undefined, undefined]);
});

test('what the rule does not allow waits for the person: a file it names, no tests, a line of another chat, a program', async (t) => {
  const r = await letting(t, { pack: 'echo {} > package.json', mode: 'chmod +x a.txt; echo x >> a.txt', link: 'ln -s a.txt b.link' });
  for (const name of ['pack', 'mode', 'link']) assert.deepEqual([r.line(name).state, r.line(name).landsAt], ['ready', undefined], name);
  const none = await row(t, { one: 'echo 1 > one.txt' }, { landing: { alone: rule } });
  await until('it was looked at', () => none.w.store.settings.ofName('toJudge').length === 0);
  assert.equal(none.line('one').landsAt, undefined, 'that there are no tests is no proof');
});

test('a file that changes in its minute sends it back to work, not into the branch', async (t) => {
  const r = await letting(t, { one: 'echo 1 > one.txt' });
  put(r.worktree('one'), 'one.txt', 'later\n');
  r.wait();
  await until('it is worked on', () => r.line('one').state === 'working');
  assert.equal(sh(r.folder, 'log', '--format=%s', 'main'), 'first');
});

test('stuck on a conflict its maker gets to work at once, the second time the person is asked', async (t) => {
  const r = await letting(t, { one: 'echo goal > a.txt' });
  commit(r.folder, 'here', { 'a.txt': 'here\n' });
  const chatId = r.chats.one!;
  const orders = () => r.w.said(chatId).filter((text) => text.startsWith('> Landing this goal met a conflict')).length;
  r.wait();
  await until('its maker is told', () => orders() === 1 && r.line('one').state === 'working');
  await until('it rests', () => r.w.line(chatId).state === 'resting');
  sh(r.worktree('one'), 'merge', '-q', '-X', 'ours', 'main');
  await r.prove('one');
  commit(r.folder, 'here again', { 'a.txt': 'and again\n' });
  await r.looked();
  assert.ok(r.line('one').landsAt);
  r.wait();
  assert.equal((await r.settled('one')).state, 'needs-you');
  assert.equal(orders(), 1);
});

test('with its cap used up the person is asked, and no agent is called', async (t) => {
  const r = await letting(t, { one: 'echo goal > a.txt' });
  r.w.store.goals.change(r.goals.one!, { capShare: 0 });
  commit(r.folder, 'here', { 'a.txt': 'here\n' });
  r.wait();
  assert.equal((await r.settled('one')).state, 'needs-you');
});

test('a core that was away gives it its minute anew, and looks at one that became ready right before', async (t) => {
  const r = await letting(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt' });
  await r.w.act({ type: 'goal-not-yet', goalId: r.goals.two! });
  r.w.store.settings.set(r.goals.two!, 'toJudge', true);
  await r.w.restart(() => r.put(minute * 60));
  await r.looked();
  for (const name of ['one', 'two']) assert.ok(r.line(name).landsAt! > r.clock.now(), name);
  assert.equal(r.line('one').state, 'ready');
  r.wait();
  assert.deepEqual([(await r.settled('one')).state, (await r.settled('two')).state], ['done', 'done']);
});

test('five ready goals, two with a common file and one red on top of the others: four land, one is mended by its own agent alone', async (t) => {
  const r = await letting(t, { one: 'echo 1 > one.txt', two: 'sed -i.bak s/one/two/ a.txt; rm a.txt.bak', three: 'echo 3 > three.txt', four: 'echo 4 >> a.txt; echo 4 > four.txt', five: 'echo 5 > five.txt' }, { tests: 'test ! -e three.txt || test ! -e five.txt' });
  r.wait();
  const states = await Promise.all(['one', 'two', 'three', 'four'].map(async (name) => (await r.settled(name)).state));
  assert.ok(states.filter((state) => state === 'done').length >= 3, states.join());
  await until('the red one is worked on', () => r.line('five').state === 'working');
  await until('its maker hears why', () => r.w.said(r.chats.five!).some((text) => text.includes('the tests were red')));
});

test('one ring a day, at the hour at which the person is mostly there, and only while something is unseen', async (t) => {
  const words: string[] = [];
  const hand = handClock();
  const r = await row(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt' }, { tests: 'true', landing: { alone: rule }, more: { clock: hand.clock } });
  r.w.core.beside.toPerson({ ring: ({ body }) => void words.push(body), sees: () => false });
  await until('both wait', () => ['one', 'two'].every((name) => r.line(name).landsAt));
  await r.w.act({ type: 'seen', chatId: r.chats.one! }, 'phone', 'the first press of the day');
  hand.put(minute + 1);
  hand.ring();
  for (const name of ['one', 'two']) await r.settled(name);
  // The person was first seen today, at this very minute: so it is at this time tomorrow.
  hand.put(23 * 60 * minute);
  hand.ring();
  assert.deepEqual(words, []);
  hand.put(60 * minute);
  hand.ring();
  assert.deepEqual(words, ['2 goals landed without you']);
  hand.ring();
  assert.equal(words.length, 1);
});

test('the disk is full while it is looked at whether a goal may land by itself: the core lives, and the goal waits for the person', async (t) => {
  const { w, goal, prove, state } = await ready(t, { work: works('echo goal > a.txt', 'a.txt') }, { alone: rule });
  const goalId = await goal();
  const errors = t.mock.method(console, 'error', () => {});
  await prove(goalId);
  const makeRoom = fill(w);
  await until('it could not be written down', () => errors.mock.calls.some(({ arguments: [text] }) => /waits for the person could not be written down/.test(text)));
  makeRoom();
  await until('it is written down', () => w.store.settings.ofName('toJudge').length === 0);
  assert.deepEqual([state(goalId).state, state(goalId).landsAt], ['ready', undefined]);
});

test('a workflow lets one of its ways land without a press, and the others wait, whatever the project says', async (t) => {
  const hand = handClock();
  const workflow: Workflow = { id: 'w', name: 'By size', uses: [], steps: [
    { kind: 'run', id: 'a', command: null, fails: 'back', times: 3 },
    { kind: 'branch', id: 'b', cases: [{ id: 'c', when: { kind: 'files', files: ['big.txt'] }, steps: [] }, { id: 'd', when: null, steps: [{ kind: 'land', id: 'e', how: 'alone' }] }] },
    { kind: 'land', id: 'f', how: 'merge' },
  ] };
  const r = await row(t, { small: 'echo 1 > small.txt', big: 'echo 1 > big.txt' }, { tests: 'true', landing: { alone: rule }, way: { workflow }, more: { clock: hand.clock } });
  await until('nothing is looked at any more', () => r.w.store.settings.ofName('toJudge').length === 0);
  assert.equal(r.line('big').landsAt, undefined, 'its way has a press, though the project would have let it go');
  assert.ok(r.line('small').landsAt! > r.w.core.goals.get(r.goals.small!).changedAt - 1);
  hand.put(minute + 1);
  hand.ring();
  const { state, landedAlone } = await r.settled('small');
  assert.deepEqual([state, landedAlone, r.line('big').state], ['done', true, 'ready']);
});

test('every command of a workflow that passed runs again when something was merged in, not only the last one, and no rule for agents stops it', async (t) => {
  const apart = 'test ! -e one.txt || test ! -e two.txt';
  const workflow: Workflow = { id: 'w', name: 'Two checks', uses: [], steps: [
    { kind: 'run', id: 'a', command: apart, fails: 'back', times: 3 }, { kind: 'run', id: 'b', command: 'true', fails: 'back', times: 3 }, { kind: 'land', id: 'c', how: 'merge' },
  ] };
  const r = await row(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt' }, { proves: [apart, 'true'], way: { workflow } });
  await r.press('one');
  assert.equal((await r.settled('one')).state, 'done');
  await r.press('two');
  const { state } = await r.settled('two');
  assert.equal(state, 'needs-you');
  assert.equal(((await r.w.core.goal(r.goals.two!))!.stuck!.why as { kind: string }).kind, 'tests');
  assert.deepEqual([r.w.core.goals.ruleOf(r.w.core.goals.get(r.goals.two!), apart)], [null]);
});

test('the tests an agent chose for "the project’s tests" run again after a merge too, though another command of the workflow came last', async (t) => {
  const apart = 'test ! -e one.txt || test ! -e two.txt';
  const workflow: Workflow = { id: 'w', name: 'Tests, then lint', uses: [], steps: [
    { kind: 'run', id: 'a', command: null, fails: 'back', times: 3 }, { kind: 'run', id: 'b', command: 'true', fails: 'back', times: 3 }, { kind: 'land', id: 'c', how: 'merge' },
  ] };
  const r = await row(t, { one: 'echo 1 > one.txt', two: 'echo 2 > two.txt' }, { proves: [apart, 'true'], agreed: [apart], way: { workflow } });
  await r.press('one');
  assert.equal((await r.settled('one')).state, 'done');
  await r.press('two');
  assert.equal((await r.settled('two')).state, 'needs-you');
});
