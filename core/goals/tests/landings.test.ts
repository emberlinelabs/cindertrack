import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { scriptedEnvironment, type Script } from '../../../adapters/testkit/scripted.ts';
import { GoalSchema } from '../../../protocol/goals.ts';
import { newId } from '../../../protocol/ids.ts';
import { Remote } from '../../chats/tests/remote.ts';
import { endRunners, frugal, fill, message, openWorld, options, until } from '../../chats/tests/world.ts';
import { commit, newFolder, newProject, pushFromElsewhere, put, read, sh } from '../../git/tests/repositories.ts';
import { settingsOn } from '../../settings.ts';
import { openStore } from '../../store/open.ts';
import { answer, began, mergePush, over, person, ready, works } from './ready.ts';
import { agreeAll } from './agree.ts';
import { someOf } from '../../../adapters/testkit/deep.ts';

const status = (folder: string) => sh(folder, 'status', '--porcelain', '-uall');

// ---- Killed at every note

/** The core dies at `cut` while it lands a goal whose base moved on both sides, beside uncommitted work of the person; the next one ends it. */
async function landCut(cut: string) {
  const { folder, server } = newProject({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const root = newFolder('home');
  const home = path.join(root, 'home');
  fs.mkdirSync(home);
  const built = path.join(root, 'built');
  const store = openStore(path.join(home, 'cindertrack.db'));
  settingsOn(store.settings).change('all', { ...frugal, landing: { ...mergePush, after: `echo built >> '${built}'` }, tests: 'test -e there.txt' });
  store.close();

  const environment = scriptedEnvironment(path.join(root, 'script.json'), { work: works(`echo goal > a.txt; echo goal > 'new café.txt'`) });
  const remote = new Remote({ home, work: folder, environment, restMs: 60_000 });
  const steps = path.join(home, 'steps');
  try {
    remote.start({ cut });
    const chatId = newId();
    await remote.act({ type: 'chat-begin', chatId, projectId: 'p', adapter: 'scripted', options, message: message('work'), ownFolder: true });
    const { line } = await remote.until(chatId, 'the work', ({ rows }) => rows.some((row) => row.kind === 'turn' && row.body.how === 'done'));
    await remote.tool(chatId, 'goal_open', { title: 'the goal', wish: 'Make it' });
    await remote.tool(chatId, 'goal_prove', { kind: 'missing', text: 'It has no tests' });
    assert.equal((await remote.tool(chatId, 'goal_ready')).ok, true);
    pushFromElsewhere(server, { 'there.txt': 'there\n' });
    commit(folder, 'here', { 'here.txt': 'here\n' });
    put(folder, 'b.txt', 'mine\n');
    put(folder, 'mine.txt', 'mine\n');

    const [goal] = await remote.goals();
    const isCut = cut !== 'never';
    const { lands } = (await remote.goal(goal!.id))!;
    const press = { type: 'goal-land', goalId: goal!.id, seen: lands!.seen } as const;
    const pressed = remote.act(press);
    if (isCut) {
      assert.equal(await remote.ended(), 'SIGKILL');
      remote.start();
    }
    await pressed;
    // Pressed again, it is one landing.
    await remote.act(press);
    for (let state = 'landing'; state === 'landing'; await new Promise((resolve) => setTimeout(resolve, 20))) state = (await remote.goals())[0]!.state;
    const [after] = await remote.goals();
    const look = await remote.look(chatId);
    await remote.close();
    return { folder, server, worktree: line.folder, state: after!.state, look: look!, question: after!.question, built: fs.existsSync(built) ? read(root, 'built').split('\n').length - 1 : 0, notes: read(home, 'steps').split('\n').filter(Boolean), steps };
  } finally {
    await remote.kill().catch(() => {});
    endRunners(home);
  }
}

const whole = await landCut('never');

test('a landing that nobody cuts goes through all its steps', () => {
  assert.deepEqual([...new Set(whole.notes)], ['commit', 'look', 'merge', 'test', 'push', 'bring-up', 'after', 'clear', 'over']);
});

test('the core is killed at each step of a landing and started again: it lands once, and the work of the person stays', { concurrency: 2 }, async (group) => {
  const cuts = ['never', ...whole.notes.flatMap((_, n) => [`before ${n + 1}`, `after ${n + 1}`])];
  await Promise.all(someOf(cuts).map((cut) => group.test(cut, async () => {
    const { folder, server, worktree, state, look, question, built } = cut === 'never' ? whole : await landCut(cut);
    assert.equal(state, 'done', JSON.stringify(question));
    assert.equal(sh(folder, 'rev-parse', 'main'), sh(server, 'rev-parse', 'main'));
    assert.equal(sh(folder, 'log', '--no-merges', '--format=%s', 'main').split('\n').sort().join(), 'first,from elsewhere,here,the goal');
    assert.deepEqual([read(folder, 'a.txt'), read(folder, 'new café.txt'), read(folder, 'b.txt')], ['goal\n', 'goal\n', 'mine\n']);
    assert.equal(status(folder), ' M b.txt\n?? mine.txt');
    assert.deepEqual([fs.existsSync(worktree), look.line.folder, look.line.branch], [false, folder, null]);
    const said = look.rows.flatMap((row) => (row.kind === 'said' ? row.body.text : []));
    assert.equal(said.filter((text) => text.startsWith('Landed in main and pushed to origin/main.')).length, 1, said.join('\n'));
    assert.ok(built === 1 || (built === 0 && said.some((text) => /nobody knows how far/.test(text))), `built ${built} times: ${said.join('\n')}`);
  })));
});

// ---- What a person sees of it

test('a conflict is asked about; the agent mends it, and it lands', async (t) => {
  const { w, folder, chatId, goal, prove, land, worktree, state } = await ready(t, { work: works('echo goal > a.txt') });
  const goalId = await goal();
  await prove(goalId);
  commit(folder, 'here', { 'a.txt': 'here\n' });
  const { state: now, question } = await land(goalId);
  assert.deepEqual([now, question!.options], ['needs-you', ['Let the agent do it', 'Later']]);
  assert.match(question!.text, /main changed the same places: a\.txt/);
  assert.equal(w.chat(chatId).runOver, true, 'the agent was let go');

  await answer(w, goalId, 'Later');
  assert.equal(state(goalId).state, 'ready');
  const page = async () => {
    const goal = await w.core.goal(goalId);
    return GoalSchema.parse(goal);
  };
  assert.deepEqual((await page()).stuck, { why: { kind: 'conflict', files: ['a.txt'], with: 'main' }, text: question!.text });
  const steps = new Set<string>();
  w.store.onChange(() => steps.add(state(goalId).step ?? state(goalId).state));
  await land(goalId);
  assert.deepEqual([...steps], ['commit', 'merge', 'clear', 'needs-you'], 'seen while it lands');
  await answer(w, goalId, question!.options[0]!);
  assert.equal(state(goalId).state, 'working');
  await w.turns(chatId, 2);
  const order = w.of(chatId, 'words').findLast(({ body }) => body.who === 'person')!.body;
  assert.match(order.text, /^Landing this goal met a conflict: main changed the same places in a\.txt/);
  assert.equal(order.from, 'app');

  sh(worktree, 'merge', '-q', '-X', 'ours', 'main');
  await prove(goalId);
  assert.equal((await land(goalId)).state, 'done');
  assert.equal(read(folder, 'a.txt'), 'goal\n');
  const { stuck, landed, step } = await page();
  assert.deepEqual([stuck, step, landed!.what.into, landed!.what.server, landed!.text], [null, undefined, 'main', 'origin/main', 'Landed in main and pushed to origin/main.']);
});

test('words of a person\'s own go to the agent; tests red after the merge are asked about with their end', async (t) => {
  const { w, folder, chatId, goal, prove, land, state } = await ready(t, { work: works('echo goal > a.txt') });
  w.core.settings.change('r', { tests: 'echo "b is wrong"; test ! -e here.txt' });
  const goalId = await goal();
  await prove(goalId);
  commit(folder, 'here', { 'here.txt': 'here\n' });
  const { question } = await land(goalId);
  assert.match(question!.text, /the tests are red[^]*b is wrong/);
  await answer(w, goalId, 'take b out');
  assert.equal(state(goalId).state, 'working');
  await until('the words', () => w.said(chatId).includes('> take b out'));
  const its = () => w.of(chatId, 'words').findLast(({ body }) => body.who === 'person')!.body;
  assert.equal(its().from, undefined, 'they are the person\'s own');

  // What a program answers for a goal of its key is nobody's will.
  await w.turns(chatId, 2);
  w.store.settings.set(goalId, 'byKey', 'ci');
  await prove(goalId);
  await w.act({ type: 'goal-send-back', goalId, round: 1, text: 'and c' });
  await until('the words of the key', () => w.said(chatId).includes('> and c'));
  assert.equal(its().from, 'app');
});

test('a landing that merges new work runs all tests of the project, also where only some of them proved the goal', async (t) => {
  const files = { 't.mjs': '', 'package.json': '{"scripts":{"test":"echo all of them; test ! -e here.txt"}}' };
  const { w, folder, chatId, goal, land } = await ready(t, { work: works('echo goal > a.txt') }, {}, true, files);
  const goalId = await goal();
  w.store.chats.change(chatId, { options: { ...w.store.chats.get(chatId)!.options, permission: 'free' } });
  await w.core.goals.prove(goalId, { kind: 'tests', command: 'node --test t.mjs' }, chatId);
  assert.deepEqual(await w.core.goals.ready(goalId, chatId), { ok: true });
  commit(folder, 'here', { 'here.txt': 'here\n' });
  assert.match((await land(goalId)).question!.text, /the tests are red[^]*all of them/);
});

test('large files are committed only after a yes, and what only the person can mend is tried again', async (t) => {
  const large = 'big.bin';
  const { w, folder, goal, prove, land, settled, worktree } = await ready(t, { work: works(`echo goal > a.txt; mkfile -n 51m ${large} 2>/dev/null || truncate -s 51M ${large}`) });
  const goalId = await goal();
  await prove(goalId);
  const { question } = await land(goalId);
  assert.match(question!.text, /over 50 MB: big\.bin/);
  assert.deepEqual(question!.options, ['Commit them', 'Later']);
  fs.writeFileSync(path.join(folder, '.git/hooks/pre-push'), '#!/bin/sh\necho no push today >&2; exit 1\n', { mode: 0o755 });
  await agreeAll(w.core);
  await answer(w, goalId, 'Commit them');
  const second = await settled(goalId);
  assert.match(second.question!.text, /no push today/);
  assert.deepEqual(second.question!.options, ['Try again', 'Later']);
  fs.rmSync(path.join(folder, '.git/hooks/pre-push'));
  await answer(w, goalId, 'Try again');
  assert.equal((await settled(goalId)).state, 'done');
  assert.deepEqual([fs.existsSync(path.join(folder, large)), fs.existsSync(worktree)], [true, false]);
});

test('in the person\'s own checkout only the files of the goal are committed, not what was changed before it began', async (t) => {
  const { w, folder, goal, prove, land, said, chatId } = await ready(t, { work: [began, person, over], more: works('echo goal > a.txt; echo goal > new.txt', 'a.txt', 'new.txt') }, { how: 'commit' }, false);
  put(folder, 'b.txt', 'mine\n');
  put(folder, 'mine.txt', 'mine\n');
  const goalId = await goal();
  await w.send(chatId, 'more');
  await w.turns(chatId, 2);
  await prove(goalId);
  const page = await w.core.goal(goalId);
  const { seen, ...lands } = page!.lands!;
  assert.deepEqual(lands, { key: 'land.commit', values: { branch: 'main' }, text: 'Commits this goal\'s changes on main.', commits: { files: 2, by: 'app', agent: true, then: '' } });
  assert.deepEqual([page!.files.map(({ path }) => path), page!.apart], [['a.txt', 'new.txt'], []], 'what was there before and has not changed is not named');
  assert.equal((await land(goalId)).state, 'done');
  assert.deepEqual(sh(folder, 'show', '--name-only', '--format=%B').split('\n').filter(Boolean), ['the goal', 'Make it', 'a.txt', 'new.txt']);
  assert.equal(status(folder), ' M b.txt\n?? mine.txt');
  assert.deepEqual(said(), ['Committed on main.']);
  assert.deepEqual([(await w.core.goal(goalId))!.lands, await w.core.goal('nobody')], [null, null]);
});

test('a goal that ended by a commit on its own branch is brought home later: by the same questions, and "later" leaves it done', async (t) => {
  const { w, folder, server, chatId, goal, prove, press, land, settled, state, worktree } = await ready(t, { work: works('echo goal > a.txt') }, { how: 'commit' });
  const goalId = await goal();
  await prove(goalId);
  const first = (await w.core.goal(goalId))!.lands!;
  assert.equal(first.key, 'land.commit');
  await land(goalId);
  const { branch } = w.line(chatId);
  const { endedAt } = w.core.goals.get(goalId);
  const page = async () => GoalSchema.parse(await w.core.goal(goalId));
  assert.deepEqual([(await page()).state, (await page()).lands!.text], ['done', `The code is on ${branch}, not in main yet. Merges ${branch} into main.`]);
  await w.act({ type: 'goal-land', goalId, seen: first.seen });
  assert.equal(state(goalId).state, 'done', 'an old press on the first button is none on this one');
  await assert.rejects(w.act({ type: 'goal-land', goalId, seen: 'bring something else' }), { code: 'goal-moved' });

  put(folder, 'a.txt', 'mine\n');
  const { question } = await land(goalId);
  assert.match(question!.text, /in the way/);
  await answer(w, goalId, question!.options[1]!);
  assert.deepEqual([state(goalId).state, w.core.goals.get(goalId).endedAt, (await page()).stuck!.why.kind], ['done', endedAt, 'dirty']);
  sh(folder, 'checkout', '-q', 'a.txt');

  put(worktree, 'a.txt', 'later\n');
  const { question: second } = await land(goalId);
  assert.match(second!.text, /Changed after the proof: a\.txt/);
  await answer(w, goalId, second!.options[1]!);
  assert.equal(state(goalId).state, 'done');
  sh(worktree, 'checkout', '-q', 'a.txt');

  const before = sh(server, 'rev-parse', 'main');
  await press(goalId);
  await press(goalId);
  assert.equal((await settled(goalId)).state, 'done');
  assert.deepEqual([read(folder, 'a.txt'), sh(server, 'rev-parse', 'main'), fs.existsSync(worktree), w.line(chatId).folder], ['goal\n', before, false, folder]);
  assert.deepEqual([(await page()).lands, (await page()).landed!.text, w.core.goals.get(goalId).endedAt], [null, 'Landed in main.', endedAt]);
});

test('once the branch it came from has the same, however it came there, nothing is offered; an agent mends a conflict of one that was done', async (t) => {
  const { w, folder, chatId, goal, prove, land, state, worktree } = await ready(t, { work: works('echo goal > a.txt') }, { how: 'commit' });
  const goalId = await goal();
  await prove(goalId);
  await land(goalId);
  commit(folder, 'the same by hand', { 'a.txt': 'goal\n' });
  assert.equal((await w.core.goal(goalId))!.lands, null);
  commit(folder, 'and another', { 'a.txt': 'here\n' });
  const { question } = await land(goalId);
  assert.match(question!.text, /changed the same places: a\.txt/);
  await answer(w, goalId, question!.options[0]!);
  assert.equal(state(goalId).state, 'working');
  await w.turns(chatId, 2);
  sh(worktree, 'merge', '-q', '-X', 'ours', 'main');
  await prove(goalId);
  assert.equal((await w.core.goal(goalId))!.lands!.key, 'land.merge');
  assert.equal((await land(goalId)).state, 'done');
  assert.equal(read(folder, 'a.txt'), 'goal\n');
});

test('without Git a goal is done with the press', async (t) => {
  const w = await openWorld(t, {});
  const chatId = await w.begin('one');
  await w.turns(chatId, 1);
  const { id } = await w.core.goals.open({ chatId, title: 'G', wish: 'W' });
  await w.core.goals.prove(id, { kind: 'missing', text: 'none' }, chatId);
  await w.core.goals.ready(id, chatId);
  await w.act({ type: 'goal-land', goalId: id, seen: '' });
  await until('it is done', () => w.core.goals.lines()[0]!.state === 'done');
  assert.match(w.of(chatId, 'said')[0]!.body.text, /no Git/);
});

test('a turn that runs comes to its end first; what is written while it lands waits, and goes on in the project\'s folder', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const script: Script = { work: works('echo goal > a.txt'), talk: [began, person, { step: 'go', file: go }, over] };
  const { w, folder, chatId, goal, prove, press, settled, state } = await ready(t, script);
  const goalId = await goal();
  await prove(goalId);
  await w.send(chatId, 'talk');
  await until('it talks', () => w.chat(chatId).turnId);
  assert.equal((await w.core.goal(goalId))!.lands!.text.startsWith(`Merges ${w.line(chatId).branch} into main and pushes to origin/main.`), true);
  await press(goalId);
  await press(goalId);
  assert.deepEqual([state(goalId).state, state(goalId).step, w.chat(chatId).turnId !== null], ['landing', 'wait', true]);
  await w.send(chatId, 'and now');
  // What a page is told, and whether the landing had written its first note by then.
  const told: string[] = [];
  w.store.onChange(({ goals }) => { if (goals.includes(goalId)) told.push(`${state(goalId).step}, ${w.store.settings.get(goalId, 'landing') ? 'noted' : 'no note'}`); });
  fs.writeFileSync(go, '');
  assert.equal((await settled(goalId)).state, 'done');
  assert.equal(told[0], 'commit, no note', 'pages hear at once that it goes on');
  await until('the answer', () => w.said(chatId).at(-1) === 'and now');
  assert.equal(w.startOf(chatId).folder, folder);
  assert.match(w.startOf(chatId).told!, /do not remember it/);
  assert.match(w.of(chatId, 'said')[0]!.body.text, /^Landed in main and pushed to origin\/main\./);
});

test('a helper that is at work in a folder of its own is not waited for, and nobody is told so', async (t) => {
  const go = path.join(newFolder('go'), 'go');
  const { w, chatId, goal, prove, press, settled, state } = await ready(t, { work: works('echo goal > a.txt'), talk: [began, person, { step: 'go', file: go }, over] });
  const goalId = await goal();
  await prove(goalId);
  const helper = await w.begin('talk', { projectId: 'r', ownFolder: true });
  await until('it talks', () => w.chat(helper).turnId);
  w.store.chats.change(helper, { parentChatId: chatId });
  await press(goalId);
  assert.notEqual(state(goalId).step, 'wait');
  assert.deepEqual([(await settled(goalId)).state, w.chat(helper).turnId !== null], ['done', true]);
  fs.writeFileSync(go, '');
});

test('another agent looks at it: a chat beside the maker\'s, once however often it is asked for', async (t) => {
  const { w, chatId, goal, prove, state } = await ready(t, { work: works('echo goal > a.txt') });
  const goalId = await goal();
  await prove(goalId);
  const check = (kind: 'read' | 'tried') => w.act({ type: 'goal-check', goalId, round: 1, kind });
  await Promise.all([check('read'), check('read'), check('tried')]);
  const beside = w.store.chats.lines().filter(({ parentChatId }) => parentChatId === chatId);
  assert.equal(beside.length, 2);
  const reader = w.store.goalChats.ofGoal(goalId).find(({ role }) => role === 'reader')!.chatId;
  await w.turns(reader, 1);
  const { from, text } = w.of(reader, 'words')[0]!.body;
  assert.deepEqual([from, /goal_prove with kind "read"/.test(text), /Make it/.test(w.startOf(reader).preface!)], ['app', true, true]);
  assert.deepEqual(w.core.desk.tools(reader).map(({ name }) => name).filter((name) => !name.startsWith('surface_')), ['goal_prove']);
  await w.core.goals.prove(goalId, { kind: 'read', text: 'fine', found: 0, fixed: 0 }, reader);
  assert.ok(state(goalId).known.some(({ kind, ok }) => kind === 'read' && ok));
  await check('read');
  await w.turns(reader, 2);
  assert.equal(w.store.chats.lines().filter(({ parentChatId }) => parentChatId === chatId).length, 2);
  await w.act({ type: 'goal-drop', goalId });
  await assert.rejects(check('read'), { code: 'goal-state' });
});

test('the disk is full while it lands: the core lives, the goal says how it ended once there is room, and lands when it is tried again', async (t) => {
  const { w, goal, prove, press, settled, server } = await ready(t, { work: works('echo goal > a.txt') });
  const goalId = await goal();
  await prove(goalId);
  const errors = t.mock.method(console, 'error', () => {});
  await press(goalId);
  const makeRoom = fill(w);
  await until('it could not say how it ended', () => errors.mock.calls.some(({ arguments: [text] }) => /ended could not be written down/.test(text)));
  makeRoom();
  const { state, question } = await settled(goalId);
  assert.equal(state, 'needs-you');
  await answer(w, goalId, question!.options[0]!);
  assert.equal((await settled(goalId)).state, 'done');
  assert.equal(sh(server!, 'show', 'main:a.txt').trim(), 'goal');
});

test('the message of the commit can be read before, and changed for this landing alone', async (t) => {
  const { w, goal, prove, settled, worktree, server } = await ready(t, { work: works('echo two > a.txt', 'a.txt') });
  const goalId = await goal();
  await prove(goalId);
  const page = (await w.core.goal(goalId))!;
  assert.equal(page.message, 'the goal\n\nMake it');
  await w.act({ type: 'goal-land', goalId, seen: page.lands!.seen, commitMessage: 'Say two\n\nOne was too few.' });
  assert.equal((await settled(goalId)).state, 'done');
  assert.equal(fs.existsSync(worktree), false);
  assert.equal(sh(server, 'log', '-1', '--no-merges', '--format=%B', 'main').trim(), 'Say two\n\nOne was too few.');
  assert.equal(w.store.settings.get(goalId, 'message'), null);
});

test('once its folder went with the merge the chat has nothing left of the old session, how full it was neither', async (t) => {
  const { w, chatId, goal, prove, land } = await ready(t, { work: works('echo goal > a.txt', 'a.txt') });
  const goalId = await goal();
  await prove(goalId);
  w.store.chats.change(chatId, { context: { used: 90_000, size: 100_000 }, nativeGoal: { state: 'at-work', text: 'All of it' } });
  assert.equal((await land(goalId)).state, 'done');
  const { agentSession, resumeFrom, warmUntil, context, nativeGoal } = w.store.chats.get(chatId)!;
  assert.deepEqual({ agentSession, resumeFrom, warmUntil, context, nativeGoal }, { agentSession: null, resumeFrom: null, warmUntil: null, context: null, nativeGoal: null });
});
