// Its agent commits before a goal lands: what is asked of it, and what is looked at before anything is merged.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Script, Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { orders } from '../../../protocol/orders.ts';
import { message, until } from '../../chats/tests/world.ts';
import { newFolder, put, sh } from '../../git/tests/repositories.ts';
import { openStore } from '../../store/open.ts';
import { began, over, person, ready, works } from './ready.ts';

const theOrder = orders.commit.slice(0, 40);
/** What the agent does when it is asked to commit: whatever else it is told it says back. */
const whenAsked = (steps: Step[]): Script => ({ work: works('echo goal > a.txt; echo new > c.txt', 'a.txt', 'c.txt'), '*': steps });
const commitsAs = (...lines: string[]) => works(lines.join('; '));
/** Made anew for each test: the file that says that the command is over would else be there from the one before. */
const inTwo = () => commitsAs('git add a.txt', 'git commit -qm "fix: a says goal"', 'git add c.txt', 'git commit -qm "feat: c is new"');
const log = (folder: string, name = 'main') => sh(folder, 'log', '--format=%s', name).trim().split('\n');

async function goalOf(t: TestContext, script: Script, more: { land?: Parameters<typeof ready>[2]; ownFolder?: boolean } = {}) {
  const r = await ready(t, script, { how: 'merge', commits: 'agent', ...more.land }, more.ownFolder ?? true);
  const goalId = await r.goal();
  if (!(more.ownFolder ?? true)) {
    // What stands in the project's own folder before a goal begins is not the goal's.
    await r.w.act({ type: 'send', chatId: r.chatId, message: message('make it') });
    await r.w.turns(r.chatId, 2);
  }
  await r.prove(goalId);
  const page = async () => (await r.w.core.goal(goalId))!;
  const asked = () => r.w.of(r.chatId, 'words').filter(({ body }) => body.who === 'person' && body.text.startsWith(theOrder));
  /** The agent has had its say, and the core has looked at it. */
  const looked = () => until('what became of the commit', () => (r.state(goalId).commitsFirst || r.state(goalId).state === 'landing' ? null : r.state(goalId)));
  return { ...r, goalId, page, asked, looked };
}

test('what the agent commits lands, in its own words and parts, and nothing of ours beside it', async (t) => {
  const g = await goalOf(t, whenAsked(inTwo()));
  assert.deepEqual((await g.page()).lands!.commits, { files: 2, by: 'agent', agent: true, then: (await g.page()).lands!.text });
  await g.press(g.goalId);
  assert.equal(g.state(g.goalId).commitsFirst, true);
  assert.equal((await g.looked()).state, 'done');
  assert.deepEqual(log(g.folder).slice(0, 2), ['feat: c is new', 'fix: a says goal']);
  assert.equal(log(g.folder).filter((one) => one.startsWith('the goal')).length, 0, log(g.folder).join('\n'));
  const [order] = g.asked();
  assert.match(order!.body.text, /a\.txt, c\.txt/);
  assert.equal(order!.body.from, 'app');
});

test('chosen for the project or for this once, CinderTrack commits; left out, the agent does', async (t) => {
  const g = await goalOf(t, whenAsked(inTwo()));
  await g.w.act({ type: 'goal-land', goalId: g.goalId, seen: (await g.page()).lands!.seen, commits: 'app' });
  assert.equal((await g.settled(g.goalId)).state, 'done');
  assert.equal(log(g.folder)[0], 'the goal');
  assert.equal(g.asked().length, 0);

  const other = await goalOf(t, whenAsked(inTwo()), { land: { commits: 'app' } });
  assert.deepEqual((await other.page()).lands!.commits, { files: 2, by: 'app', agent: true, then: (await other.page()).lands!.text });
  assert.equal((await other.land(other.goalId)).state, 'done');
  assert.equal(log(other.folder)[0], 'the goal');

  const unsaid = await goalOf(t, whenAsked(inTwo()), { land: { commits: undefined } });
  assert.equal((await unsaid.page()).lands!.commits!.by, 'agent');
  await unsaid.press(unsaid.goalId);
  assert.equal((await unsaid.looked()).state, 'done');
  assert.equal(log(unsaid.folder)[0], 'feat: c is new');
});

test('with nothing left to commit nobody is asked, and it lands at once', async (t) => {
  const g = await goalOf(t, whenAsked(inTwo()));
  sh(g.worktree, 'add', '-A');
  sh(g.worktree, 'commit', '-qm', 'fix: by hand');
  assert.equal((await g.page()).lands!.commits, undefined);
  assert.equal((await g.land(g.goalId)).state, 'done');
  assert.deepEqual([log(g.folder)[0], g.asked().length], ['fix: by hand', 0]);
});

test('an agent that may only read or plan is not asked', async (t) => {
  const g = await goalOf(t, whenAsked(inTwo()));
  g.w.store.chats.change(g.chatId, { options: { ...g.w.line(g.chatId).options, permission: 'plan' } });
  assert.deepEqual([(await g.page()).lands!.commits!.agent, (await g.page()).lands!.commits!.by], [false, 'app']);
  assert.equal((await g.land(g.goalId)).state, 'done');
  assert.deepEqual([log(g.folder)[0], g.asked().length], ['the goal', 0]);
});

test('a file that changes on the way is shown anew, and nothing lands', async (t) => {
  const g = await goalOf(t, whenAsked(commitsAs('echo formatted > a.txt', 'git add -A', 'git commit -qm "fix: a"')));
  const before = log(g.folder)[0];
  await g.press(g.goalId);
  await until('the agent hears of it', () => g.w.of(g.chatId, 'words').find(({ body }) => body.text.startsWith('Files changed after you proved this goal: a.txt')) ?? null);
  assert.equal(g.state(g.goalId).commitsFirst, undefined);
  assert.notEqual(g.state(g.goalId).state, 'done');
  assert.equal(log(g.folder)[0], before);
});

test('what is not as it was asked is named, and the goal is ready as before', async (t) => {
  const stopped: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'failed', error: { code: 'other', text: 'No' } };
  for (const [what, steps, why, says] of [
    ['it did nothing', [began, person, over], 'not', /did not commit its work/],
    ['its turn failed', [...commitsAs('git add -A', 'git commit -qm all').slice(0, -1), stopped], 'not', /did not commit its work/],
    ['it left a file', commitsAs('git add a.txt', 'git commit -qm a'), 'open', /left these files uncommitted: c\.txt/],
  ] as [string, Step[], string, RegExp][]) {
    const g = await goalOf(t, whenAsked(steps));
    const before = log(g.folder)[0];
    await g.press(g.goalId);
    const { state } = await g.looked();
    const { stuck } = await g.page();
    assert.deepEqual([state, stuck?.why.kind === 'committer' && stuck.why.why, log(g.folder)[0]], ['ready', why, before], what);
    assert.match(stuck!.text, says, what);
    assert.ok(g.said().some((text) => says.test(text)), what);
    // The button is there again, and CinderTrack can do it.
    await g.w.act({ type: 'goal-land', goalId: g.goalId, seen: (await g.page()).lands!.seen, commits: 'app' });
    assert.equal((await g.settled(g.goalId)).state, 'done', what);
  }
});

test('in the project\'s own folder a file of the person that went along is named, and not pushed', async (t) => {
  const script = { ...(whenAsked(commitsAs('git add -A', 'git commit -qm "fix: all of it"')) as Record<string, Step[]>), work: [began, person, over], 'make it': works('echo goal > a.txt; echo new > c.txt', 'a.txt', 'c.txt') };
  const g = await goalOf(t, script, { land: { how: 'merge-push' }, ownFolder: false });
  put(g.folder, 'mine.txt', 'half a thought\n');
  await g.press(g.goalId);
  assert.equal((await g.looked()).state, 'ready');
  const { stuck } = await g.page();
  assert.ok(stuck?.why.kind === 'committer' && stuck.why.why === 'stray', JSON.stringify(stuck));
  assert.deepEqual(stuck.why.files, ['mine.txt']);
  assert.notEqual(log(g.server!)[0], 'fix: all of it');
});

test('pressed twice it is one order; "Not yet" ends it, and what is committed stays so', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const g = await goalOf(t, whenAsked([began, person, { step: 'go', file: go }, ...inTwo().slice(2)]));
  const before = log(g.folder)[0];
  await g.press(g.goalId);
  await g.press(g.goalId);
  await until('the order', () => (g.asked().length > 0 ? true : null));
  await g.w.act({ type: 'goal-not-yet', goalId: g.goalId });
  assert.equal(g.state(g.goalId).commitsFirst, undefined);
  fs.writeFileSync(go, '');
  await g.w.turns(g.chatId, 2);
  await until('its commits', () => (log(g.worktree, 'HEAD')[0] === 'feat: c is new' ? true : null));
  assert.deepEqual([g.asked().length, g.state(g.goalId).state, log(g.folder)[0]], [1, 'ready', before]);
  // All of it is committed: the next press lands it, and asks nobody.
  assert.equal((await g.land(g.goalId)).state, 'done');
  assert.deepEqual([g.asked().length, log(g.folder)[0]], [1, 'feat: c is new']);
});

test('while the agent works on something else it is not asked', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const g = await goalOf(t, { ...(whenAsked(inTwo()) as Record<string, Step[]>), wait: [began, person, { step: 'go', file: go }, over] });
  await g.w.act({ type: 'send', chatId: g.chatId, message: message('wait') });
  await until('its turn', () => (g.w.line(g.chatId).state === 'working' ? true : null));
  await assert.rejects(g.press(g.goalId), { code: 'busy' });
  assert.equal(g.state(g.goalId).commitsFirst, undefined);
  fs.writeFileSync(go, '');
});

test('several land with one press, each after its agent has committed', async (t) => {
  // The second one's agent says that it has, and does nothing.
  const idle: Step[] = [began, person, over];
  const g = await goalOf(t, { ...(whenAsked(inTwo()) as Record<string, Step[]>), more: idle, [orders.commit.replace('{files}', 'd.txt')]: idle });
  const second = newId();
  await g.w.act({ type: 'chat-begin', chatId: second, projectId: 'r', adapter: 'scripted', options: g.w.line(g.chatId).options, message: message('more'), ownFolder: true });
  await g.w.turns(second, 1);
  put(g.w.line(second).folder, 'd.txt', 'by hand\n');
  const { id } = await g.w.core.goals.open({ chatId: second, title: 'the second', wish: 'Too' });
  await g.w.core.goals.prove(id, { kind: 'missing', text: 'None' }, second);
  await g.w.core.goals.ready(id, second);
  const seen = async (goalId: string) => ({ goalId, seen: (await g.w.core.goal(goalId))!.lands!.seen });
  await g.w.act({ type: 'goals-land', goals: [await seen(g.goalId), await seen(id)] });
  const first = await g.looked();
  assert.equal(first.state, 'done', JSON.stringify([first, (await g.page()).stuck, g.said()]));
  assert.ok(log(g.folder).includes('feat: c is new'));
  const other = await until('the second', () => (g.state(id).commitsFirst || g.state(id).state === 'landing' ? null : g.state(id)));
  assert.equal(other.state, 'ready');
});

test('the next core goes on where the last one ended: before the agent was heard, and between its commit and the landing', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  for (const isThereBefore of [false, true]) {
    const g = await goalOf(t, whenAsked([began, person, { step: 'go', file: go }, ...inTwo().slice(2)]));
    await g.press(g.goalId);
    await until('the order', () => (g.asked().length > 0 ? true : null));
    await g.w.restart(async () => {
      if (!isThereBefore) return;
      // Its runner ends the turn while there is no core.
      fs.writeFileSync(go, '');
      await until('its commits', () => (log(g.worktree, 'HEAD')[0] === 'feat: c is new' ? true : null));
    });
    if (!isThereBefore) assert.equal(g.state(g.goalId).commitsFirst, true);
    fs.writeFileSync(go, '');
    const { state } = await g.looked();
    assert.equal(state, 'done', JSON.stringify([isThereBefore, (await g.page()).stuck, g.said()]));
    assert.deepEqual([log(g.folder)[0], g.asked().length], ['feat: c is new', 1]);
    fs.rmSync(go);
  }
});

test('a core that ended after the turn was heard, and before it was looked at, is followed by one that does', async (t) => {
  const g = await goalOf(t, whenAsked(inTwo()));
  const { lands } = await g.page();
  const { ids } = g.w.store.settings.get(g.goalId, 'proven') as { ids: Record<string, string> };
  await g.w.restart(() => {
    const head = sh(g.worktree, 'rev-parse', 'HEAD').trim();
    sh(g.worktree, 'add', '-A');
    sh(g.worktree, 'commit', '-qm', 'fix: before the end');
    const store = openStore(path.join(g.w.home, 'cindertrack.db'));
    store.settings.set(g.goalId, 'toCommit', { press: { seen: lands!.seen }, round: 1, orderId: 'gone', branch: sh(g.worktree, 'symbolic-ref', '--short', 'HEAD').trim(), head, ids });
    store.close();
  });
  assert.equal((await g.looked()).state, 'done');
  assert.deepEqual([log(g.folder)[0], g.asked().length], ['fix: before the end', 0]);
});

test('a commit on another branch is not the one that was asked for', async (t) => {
  for (const ownFolder of [true, false]) {
    const script = { ...(whenAsked(commitsAs('git checkout -qb other', 'git add -A', 'git commit -qm "fix: elsewhere"')) as Record<string, Step[]>), 'make it': works('echo goal > a.txt; echo new > c.txt', 'a.txt', 'c.txt'), ...(!ownFolder && { work: [began, person, over] }) };
    const g = await goalOf(t, script, { ownFolder });
    const before = log(g.folder)[0];
    await g.press(g.goalId);
    assert.equal((await g.looked()).state, 'ready');
    const { stuck } = await g.page();
    assert.deepEqual([stuck?.why.kind === 'committer' && stuck.why.why, log(g.folder)[0]], ['not', before], `ownFolder: ${ownFolder}`);
  }
});

test('Stop ends the commit and nothing lands; a word to the agent meanwhile is heard before anything does', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const waits: Step[] = [began, person, { step: 'go', file: go }, ...inTwo().slice(2)];
  const g = await goalOf(t, whenAsked(waits));
  const before = log(g.folder)[0];
  await g.press(g.goalId);
  await until('its turn', () => (g.w.line(g.chatId).state === 'working' && g.asked().length > 0 ? true : null));
  await g.w.act({ type: 'stop', chatId: g.chatId });
  assert.equal((await g.looked()).state, 'ready');
  assert.equal(log(g.folder)[0], before);
  assert.ok(g.said().some((text) => /did not commit its work/.test(text)));

  const more = { ...(whenAsked(waits) as Record<string, Step[]>), 'And this': works('echo changed > a.txt', 'a.txt') };
  const other = await goalOf(t, more);
  const first = log(other.folder)[0];
  await other.press(other.goalId);
  await until('its turn', () => (other.asked().length > 0 ? true : null));
  await other.w.act({ type: 'send', chatId: other.chatId, message: message('And this') });
  fs.writeFileSync(go, '');
  await until('both turns', () => (other.w.of(other.chatId, 'words').some(({ body }) => body.text.startsWith('Files changed after you proved this goal: a.txt')) ? true : null));
  assert.notEqual(other.state(other.goalId).state, 'done');
  assert.equal(log(other.folder)[0], first);
});

test('an agent may put its own commits together anew; dropped meanwhile, nothing lands', async (t) => {
  const g = await goalOf(t, whenAsked(commitsAs('git add -A', 'git commit -q --amend -m "fix: all in one"')));
  // It had committed some of it before, on its own branch.
  sh(g.worktree, 'add', 'a.txt');
  sh(g.worktree, 'commit', '-qm', 'wip');
  await g.press(g.goalId);
  assert.equal((await g.looked()).state, 'done');
  assert.deepEqual(log(g.folder).slice(0, 2), ['fix: all in one', 'first']);

  const go = path.join(newFolder('go'), 'go');
  const other = await goalOf(t, whenAsked([began, person, { step: 'go', file: go }, ...inTwo().slice(2)]));
  await other.press(other.goalId);
  await until('its turn', () => (other.asked().length > 0 ? true : null));
  // Called off and pressed again while it is still at it: it is not asked twice.
  await other.w.act({ type: 'goal-not-yet', goalId: other.goalId });
  await assert.rejects(other.press(other.goalId), { code: 'busy' });
  await other.w.act({ type: 'goal-drop', goalId: other.goalId });
  fs.writeFileSync(go, '');
  await other.w.turns(other.chatId, 2);
  assert.deepEqual([other.state(other.goalId).state, log(other.folder)[0], other.asked().length], ['dropped', 'first', 1]);
});

test('sent back while its agent commits and ready again before that turn is over: the new round is not taken for the one that was pressed', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const g = await goalOf(t, whenAsked([began, person, { step: 'go', file: go }, over]));
  await g.press(g.goalId);
  await until('the order', () => (g.asked().length > 0 ? true : null));
  await g.w.act({ type: 'goal-send-back', goalId: g.goalId, round: 1, text: 'And this' });
  await g.prove(g.goalId);
  const { round, state, commitsFirst } = g.state(g.goalId);
  assert.deepEqual([round, state, commitsFirst], [2, 'ready', undefined]);
  fs.writeFileSync(go, '');
});

test('one press for several does not ask an agent in whose chat Stop holds messages: that goal is named, and nothing is written down for it', async (t) => {
  const g = await goalOf(t, whenAsked(inTwo()));
  g.w.store.outbox.hold(g.chatId, 'person');
  g.w.store.outbox.add(g.chatId, { id: 'held', text: 'delete the old backups', files: [] }, 1);
  const { seen } = (await g.page()).lands!;
  await assert.rejects(g.w.act({ type: 'goals-land', goals: [{ goalId: g.goalId, seen }] }), { code: 'goal-moved' });
  assert.deepEqual([g.state(g.goalId).commitsFirst, g.w.line(g.chatId).queue.map(({ id }) => id)], [undefined, ['held']]);
});

test('ended while its agent commits: nothing lands after it, and its agent cannot end over a press', async (t) => {
  const g = await goalOf(t, whenAsked([began, person]));
  await g.press(g.goalId);
  await until('its turn', () => g.asked().length > 0 || null);
  assert.deepEqual(await g.w.core.goals.end(g.goalId, g.chatId), { ok: false, why: 'word' });
  await g.w.act({ type: 'goal-end', goalId: g.goalId, round: 1 });
  await g.w.act({ type: 'stop', chatId: g.chatId });
  await g.w.turns(g.chatId, 2);
  assert.deepEqual([g.state(g.goalId).state, g.state(g.goalId).commitsFirst, log(g.folder).includes('the goal')], ['done', undefined, false]);
  // Nothing is lost: the folder of the chat can still be brought home.
  assert.equal((await g.w.core.home.of(g.chatId)).ways[0]!.how, 'merge');
});
