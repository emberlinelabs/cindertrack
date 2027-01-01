import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';

import type { Preset } from '../../../protocol/services.ts';
import type { Step, Workflow } from '../../../protocol/workflows.ts';
import { orderIn } from '../../../protocol/orders.ts';
import { lookedAt } from '../proofs.ts';
import { world } from './help.ts';

const run = (id: string, command: string | null, times = 1): Step => ({ kind: 'run', id, command, fails: 'back', times });
const fork = (when: Extract<Step, { kind: 'branch' }>['cases'][number]['when'], steps: Step[], otherwise: Step[] = []): Step =>
  ({ kind: 'branch', id: 'fork', cases: [{ id: 'yes', when, steps }, { id: 'no', when: null, steps: otherwise }] });
const land: Step = { kind: 'land', id: 'end', how: 'pull-request' };
const workflow = (...steps: Step[]): Workflow => ({ id: 'mine', name: 'Mine', uses: ['verify'], steps: [...steps, land] });

function using(t: Parameters<typeof world>[0], its: Workflow, how: Parameters<typeof world>[1] = {}) {
  const w = world(t, how);
  w.settings.fix('maker', 'p', undefined, its);
  return w;
}

test('ready is refused until each step on the way is shown, and the goal then lands as its way says', async (t) => {
  const { goals, open, row, makes } = using(t, workflow(run('one', 'true'), fork({ kind: 'files', files: ['web/**'] }, [run('two', 'exit 0')])));
  const { id } = await open();
  makes('a.txt', 'two\n');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.match((await goals.wanted(id)).says, /exactly this command: true\nThen call goal_ready\./);
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  const page = await goals.page(id);
  assert.deepEqual([page.workflow!.name, ...page.workflow!.steps.map(({ kind, state }) => `${kind} ${state}`)], ['Mine', 'run done', 'land open']);
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
  assert.deepEqual([row(id).state, row(id).land.how], ['ready', 'pull-request']);
});

test('a trial without a fault brings its pictures or is refused; what it found, and what nobody wants pictures of, is taken without', async (t) => {
  const trial: Step = { kind: 'check', id: 'try', does: 'try', who: null, uses: [], pictures: true, fails: 'back', times: 3 };
  const { goals, open, makes, addChat } = using(t, workflow(fork({ kind: 'files', files: ['*.css'] }, [trial, { kind: 'ask', id: 'sure', question: 'Good?' }])));
  const { id } = await open();
  makes('a.css', 'two\n');
  addChat('trier', 'free', 'maker');
  goals.join(id, 'trier', 'breaker');
  const said = { kind: 'tried', text: 'It opens.', found: 1, fixed: 1 } as const;
  const picture = { name: 'a.png', mime: 'image/png', path: '/files/a.png', bytes: 1, caption: 'The list, phone' };
  assert.equal(await goals.wantsPictures(id, 'trier'), true);
  await assert.rejects(goals.prove(id, said, 'trier'), /at least one picture/);
  assert.equal((await goals.prove(id, { ...said, fixed: 0 }, 'trier')).ok, false, 'a fault needs none');
  assert.deepEqual((await goals.prove(id, said, 'trier', [picture])).pictures, [picture]);
  assert.equal(await goals.wantsPictures(id, 'trier'), false, 'they are there');
  const page = await goals.page(id);
  assert.deepEqual([page.proofs.map(({ pictures }) => pictures), page.workflow!.steps[0]!.state], [[undefined, [picture]], 'done']);
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: [], asks: true });
  assert.deepEqual(goals.lines()[0]!.question!.pictures, [picture], 'seen before the person answers');
  await goals.answer(id, 'Go on');
  assert.equal(goals.lines()[0]!.state, 'ready');

  makes('a.css', 'three\n');
  await goals.wanted(id);
  assert.deepEqual((await goals.page(id)).proofs.map(({ old }) => old), [true, true], 'pictures of what is no more');
});

test('what a trial showed stays in sight when somebody says "no faults" again without pictures, and nobody else can add any', async (t) => {
  const trial = (id: string, more = {}): Step => ({ kind: 'check', id, does: 'try', who: null, uses: [], fails: 'back', times: 3, ...more });
  const { goals, open, makes, addChat, store, folder } = using(t, workflow(trial('seen', { pictures: true }), trial('again'), { kind: 'ask', id: 'sure', question: 'Good?' }));
  const { id } = await open();
  makes('a.css', 'two\n');
  for (const chat of ['trier', 'other']) {
    addChat(chat, 'free', 'maker');
    goals.join(id, chat, 'breaker');
  }
  const said = { kind: 'tried', text: 'It opens.', found: 0, fixed: 0 } as const;
  const picture = { name: 'a.png', mime: 'image/png', path: '/files/a.png', bytes: 1, caption: 'The list, phone' };
  await goals.prove(id, said, 'trier', [picture]);
  assert.equal((await goals.prove(id, said, 'other')).pictures, undefined, 'the second step wants none');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: [], asks: true });
  assert.deepEqual(goals.lines()[0]!.question!.pictures, [picture], 'those of the trial before the last');
  assert.deepEqual((await goals.prove(id, said, 'trier')).pictures, [picture], 'the files are the same');
  assert.equal((await goals.prove(id, { ...said, kind: 'read' }, 'other', [picture])).pictures, undefined, 'who only reads saw nothing');

  makes('a.css', 'three\n');
  await assert.rejects(goals.prove(id, said, 'trier'), /at least one picture/, 'what it showed is no more, also when nobody has looked since');
  store.settings.set('trier', lookedAt, execFileSync('git', ['rev-parse', 'HEAD^{tree}'], { cwd: folder, encoding: 'utf8' }).trim());
  const late = await goals.prove(id, said, 'trier');
  assert.deepEqual([late.old, late.pictures], [true, undefined], 'files changed under its hands: no pictures of what does not count');
});

test('where no step wants pictures, none are kept', async (t) => {
  const { goals, open, makes, addChat } = using(t, workflow({ kind: 'check', id: 'try', does: 'try', who: null, uses: [], fails: 'back', times: 3 }));
  const { id } = await open();
  makes('a.css', 'two\n');
  addChat('trier', 'free', 'maker');
  goals.join(id, 'trier', 'breaker');
  assert.equal((await goals.prove(id, { kind: 'tried', text: 'It opens.', found: 0, fixed: 0 }, 'trier', [{ name: 'a.png', mime: 'image/png', path: '/files/a.png', bytes: 1 }])).pictures, undefined);
});

test('a question of the workflow is asked by the app once all before it is shown; a yes goes on without the agent', async (t) => {
  const { goals, open, row, makes, sent } = using(t, workflow(run('one', 'true'), { kind: 'ask', id: 'sure', question: 'Is this what you meant?' }));
  const { id } = await open();
  makes('a.txt', 'two\n');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.equal(row(id).state, 'working', 'not before the tests');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: [], asks: true });
  assert.deepEqual([row(id).question!.text, row(id).question!.options], ['Is this what you meant?', ['Go on', 'Not like this']]);
  await goals.answer(id, 'Go on');
  assert.equal(row(id).state, 'ready');
  assert.deepEqual(sent, [], 'nothing is left for its agent');
});

test('any other answer goes to the agent, and a yes to files that changed meanwhile is none', async (t) => {
  const { goals, open, row, makes, sent } = using(t, workflow(run('one', 'true'), { kind: 'ask', id: 'sure', question: 'Good?' }));
  const { id } = await open();
  const asks = async (text: string) => {
    makes('a.txt', text);
    await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
    assert.equal((await goals.ready(id, 'maker') as { asks?: true }).asks, true);
  };
  await asks('two\n');
  await goals.answer(id, 'Make it blue');
  assert.equal(row(id).state, 'working');
  assert.match(sent.at(-1)!.text, /asked before the goal goes on: Good\?\n.*Their answer: Make it blue/);
  await asks('three\n');
  makes('a.txt', 'four\n');
  await goals.answer(id, 'Go on');
  assert.equal(row(id).state, 'working');
  assert.match(sent.at(-1)!.text, /The person wants you to go on.*Still wanted, in this order/s);
});

test('a command of a condition says which way it goes, once the steps before it are shown, and again for other files', async (t) => {
  const { goals, open, row, write, makes, said } = using(t, workflow(run('one', 'true'), fork({ kind: 'command', command: 'test -f urgent' }, [run('two', 'exit 0')])));
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual((await goals.page(id)).workflow!.steps.map(({ kind }) => kind), ['run', 'decide']);
  write('urgent', '');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] }, 'the file is new, so the first is to be shown again');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.match((await goals.wanted(id)).says, /1\. .*exit 0/);
  await goals.prove(id, { kind: 'tests', command: 'exit 0' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
  assert.equal(row(id).state, 'ready');
  assert.deepEqual(said, []);
});

test('a condition whose command is not there counts as so, and the person reads why', async (t) => {
  const { goals, open, makes, said } = using(t, workflow(fork({ kind: 'command', command: 'no-such-program' }, [run('two', 'exit 0')])));
  const { id } = await open();
  makes('a.txt', 'two\n');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.match(said[0]!, /could not be run: no-such-program/);
});

test('a command of the workflow runs without a yes, and the person is asked once it has failed too often', async (t) => {
  const { goals, open, row, makes, store, sent } = using(t, workflow(run('lint', 'exit 3')));
  store.chats.change('maker', { options: { model: null, effort: null, permission: 'ask', fast: false } });
  const { id } = await open();
  makes('a.txt', 'two\n');
  const red = () => goals.prove(id, { kind: 'tests', command: 'exit 3' }, 'maker');
  assert.equal((await red()).ok, false);
  assert.equal(row(id).state, 'working', 'once is allowed');
  await red();
  assert.equal(row(id).state, 'needs-you');
  assert.match(row(id).question!.text, /Failed more often than your workflow allows: exit 3/);
  await goals.answer(id, 'Go on');
  assert.match(sent.at(-1)!.text, /exactly this command: exit 3/);
  await red();
  assert.equal(row(id).state, 'working', 'counted anew');
});

test('a goal the person sets passes the tests, whatever the workflow leaves out; and it begins anew in the next round', async (t) => {
  const { goals, open, settings, makes, row } = using(t, workflow({ kind: 'ask', id: 'sure', question: 'Good?' }));
  settings.askForTests('maker', 'p');
  const { id } = await open();
  makes('a.txt', 'two\n');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  await goals.ready(id, 'maker');
  await goals.answer(id, 'Go on');
  assert.equal(row(id).state, 'ready');
  goals.sendBack(id, 'Once more');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.equal((await goals.ready(id, 'maker') as { asks?: true }).asks, true, 'the yes was for the round before');
});

test('where others write the code one of them has to have worked: the person may let it through, sent back it still counts, and the next round begins anew', async (t) => {
  const its: Workflow = { ...workflow(run('one', 'true')), agent: { adapter: 'claude', model: 'plans', effort: null }, builders: [{ adapter: 'codex', model: 'builds', effort: null }] };
  const { goals, open, settings, store, makes, addChat, row, folder } = using(t, its);
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  for (const _ of [1, 2, 3]) assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: [] });
  assert.match(row(id).question!.text, /another agent writing the code/);
  assert.equal(row(id).question!.options.length, 3, 'nobody may be there to write it, so they can take it as it is');
  await goals.answer(id, row(id).question!.options[0]!);

  const state = async () => (await goals.page(id)).workflow?.built?.state;
  addChat('stranger', 'free', 'maker', 'codex');
  goals.worked(id, 'stranger');
  assert.equal(await state(), 'open', 'another model than the person chose');
  addChat('worker', 'free', 'maker', 'codex');
  store.chats.change('worker', { options: { ...store.chats.get('worker')!.options, model: 'builds' } });
  goals.worked(id, 'worker');
  assert.equal(await state(), 'done');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
  goals.sendBack(id, 'Once more');
  assert.equal(await state(), 'done');

  addChat('next');
  settings.fix('next', 'p', undefined, its);
  (await goals.again(id, { folder, branch: null, cutFrom: null }, null))('next');
  assert.equal(await state(), 'open');
});

test('a check by a preset takes an agent of that preset; one that is deleted holds nothing up', async (t) => {
  const presets: Preset[] = [{ id: 'p1', name: 'Review', note: '', adapter: 'codex', model: null, effort: null, permission: 'ask' }];
  const { goals, open, makes, addChat } = using(t, workflow({ kind: 'check', id: 'a', does: 'read', who: 'review', uses: ['read-again'], fails: 'back', times: 2 }), { presets });
  addChat('stranger', 'free', 'maker', 'claude');
  addChat('named', 'free', 'maker', 'codex');
  const { id } = await open();
  makes('a.txt', 'two\n');
  const reads = async (chat: string, found = 0) => {
    goals.join(id, chat, 'reader');
    await goals.prove(id, { kind: 'read', text: 'Looked', found, fixed: 0 }, chat);
  };
  await reads('stranger');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['read'] });
  assert.match((await goals.wanted(id)).says, /role "reader" and name "review", and tell it to use read-again/);
  await reads('named', 1);
  assert.equal((await goals.page(id)).workflow!.steps[0]!.state, 'failed');
  await reads('named');
  assert.equal((await goals.page(id)).workflow!.steps[0]!.state, 'done');
  presets.length = 0;
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
});

test('a yes is for the files as they were when it was asked, also where the question comes first', async (t) => {
  const { goals, open, row, makes } = using(t, workflow({ kind: 'ask', id: 'sure', question: 'Good?' }));
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.ready(id, 'maker');
  makes('a.txt', 'three\n');
  // Somebody has its page open, which looks at the files too.
  await goals.page(id);
  await goals.answer(id, 'Go on');
  assert.deepEqual([row(id).state, row(id).question?.text], ['needs-you', 'Good?'], 'asked again');
  await goals.answer(id, 'Go on');
  assert.equal(row(id).state, 'ready');
});

test('what the person writes in the chat leaves a question of the workflow for later, and is no yes to it', async (t) => {
  const { goals, open, row, makes } = using(t, workflow({ kind: 'ask', id: 'sure', question: 'Good?' }));
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.ready(id, 'maker');
  goals.written('maker');
  assert.equal(row(id).state, 'working');
  assert.equal((await goals.ready(id, 'maker') as { asks?: true }).asks, true);
});

test('that something failed too often waits for the person when a turn begins, and any answer of theirs counts anew', async (t) => {
  const { goals, open, row, makes } = using(t, workflow(run('lint', 'exit 3', 1)));
  const { id } = await open();
  makes('a.txt', 'two\n');
  const red = () => goals.prove(id, { kind: 'tests', command: 'exit 3' }, 'maker');
  const begins = () => goals.heard('maker', { type: 'turn-began', turnId: 'next' });
  const asks = () => row(id).question?.text ?? row(id).state;
  await red();
  await red();
  await begins();
  assert.match(asks(), /Failed more often/);
  await goals.answer(id, row(id).question!.options[2]!);
  await begins();
  assert.doesNotMatch(asks(), /working/, 'nor while they think about giving it up');
  await goals.answer(id, row(id).question!.options[1]!);
  assert.match(asks(), /Failed more often/);
  await goals.answer(id, 'Leave the old rule out');
  await red();
  assert.equal(asks(), 'working', 'their own words count as going on');
  await red();
  assert.match(asks(), /Failed more often/);
  goals.written('maker');
  await red();
  assert.equal(asks(), 'working', 'and so does what they write in the chat');
});

test('faults that a reviewer who is gone has left hold nothing up once the person said to go on', async (t) => {
  const { goals, open, row, makes, addChat } = using(t, workflow({ kind: 'check', id: 'a', does: 'read', who: null, uses: [], fails: 'ask', times: 1 }));
  addChat('gone', 'free', 'maker', 'codex');
  addChat('next', 'free', 'maker', 'codex');
  const { id } = await open();
  makes('a.txt', 'two\n');
  const reads = async (chat: string, found = 0) => {
    goals.join(id, chat, 'reader');
    await goals.prove(id, { kind: 'read', text: 'Looked', found, fixed: 0 }, chat);
  };
  await reads('gone', 2);
  assert.equal(row(id).state, 'needs-you');
  await goals.answer(id, 'Go on');
  assert.equal((await goals.page(id)).workflow!.steps[0]!.state, 'open', 'that is no review yet');
  await reads('next');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
});

test('a condition whose command writes files: what was shown before it is shown again', async (t) => {
  const { goals, open, row, makes } = using(t, workflow(run('one', 'true'), fork({ kind: 'command', command: 'echo more >> a.txt' }, [])));
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  assert.equal(row(id).state, 'working');
});

test('a goal that is over still tells the way it took', async (t) => {
  const { goals, open, makes } = using(t, workflow(run('one', 'true')));
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  await goals.ready(id, 'maker');
  goals.landing(id);
  goals.done(id);
  assert.deepEqual((await goals.page(id)).workflow?.steps.map(({ kind, state }) => `${kind} ${state}`), ['run done', 'land done']);
});

test('another workflow for one chat holds for its open goal at once, its agent is told, and nobody else gets it', async (t) => {
  const { goals, open, sent, settings, makes } = using(t, workflow(run('one', 'true')));
  const { id } = await open();
  makes('a.txt', 'two\n');
  const other = { ...workflow(run('one', 'true'), run('two', 'exit 0')), uses: ['lean'] };
  await goals.follow('maker', other);
  const told = orderIn(sent.at(-1)!.text);
  assert.equal(told?.key, 'workflow');
  assert.match(told!.values.wanted!, /lean[^]*exit 0/);
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] }, 'the new step is asked for');
  assert.deepEqual(goals.wayOf('maker'), { level: 'own', workflow: other });
  assert.equal(settings.of('p').workflow, null);
  const count = sent.length;
  await goals.follow('maker', structuredClone(other));
  assert.equal(sent.length, count, 'the same again is no news');
});

test('a goal that waits for the person goes back to its agent with the new workflow, one that lands keeps its own', async (t) => {
  const { goals, open, sent, makes, store, row } = using(t, workflow(run('one', 'true')));
  const { id } = await open();
  makes('a.txt', 'two\n');
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  await goals.ready(id, 'maker');
  await goals.follow('maker', workflow(run('two', 'exit 0')));
  assert.deepEqual([row(id).state, row(id).round, orderIn(sent.at(-1)!.text)?.key], ['working', 2, 'workflow']);
  await goals.prove(id, { kind: 'tests', command: 'exit 0' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
  store.goals.change(id, { state: 'landing' });
  await assert.rejects(goals.follow('maker', workflow(run('three', 'true'))), /moved on/);
  assert.equal(goals.wayOf('maker')!.workflow!.steps[0]!.id, 'two');
});

test('a question of the workflow before goes with it, and a yes holds only for a step that stayed as it was', async (t) => {
  const good = (question: string): Step => ({ kind: 'ask', id: 'sure', question });
  const { goals, open, sent, makes, row } = using(t, workflow(good('Good?')));
  const { id } = await open();
  makes('a.txt', 'two\n');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: [], asks: true });
  await goals.follow('maker', workflow(good('Really good?')));
  assert.deepEqual([row(id).state, goals.lines()[0]!.question], ['working', null]);
  await goals.ready(id, 'maker');
  assert.equal(goals.lines()[0]!.question!.text, 'Really good?');
  await goals.answer(id, 'Go on');
  assert.equal(row(id).state, 'ready');
  // The yes was to other words, so it is asked again.
  await goals.follow('maker', workflow(run('two', 'exit 0'), good('Good for everybody?')));
  assert.match(orderIn(sent.at(-1)!.text)!.values.wanted!, /exit 0/, 'its agent hears what the new round has to show');
  await goals.prove(id, { kind: 'tests', command: 'exit 0' }, 'maker');
  await goals.ready(id, 'maker');
  assert.equal(goals.lines()[0]!.question!.text, 'Good for everybody?');
});

test('a goal that stopped at its budget or in its landing is not set going by another workflow', async (t) => {
  const { goals, open, sent, store, settings, row } = using(t, workflow(run('one', 'true')));
  const { id } = await open();
  const asks = (about: object) => store.goals.change(id, { state: 'needs-you', question: { id: 'q', text: 'Go on?', options: ['Yes', 'No'], about } as never });
  asks({ kind: 'cap', of: 'goal', next: 0.2 });
  await goals.follow('maker', workflow(run('two', 'exit 0')));
  assert.deepEqual([row(id).state, sent.length, goals.wayOf('maker')!.workflow!.steps[0]!.id], ['needs-you', 0, 'two']);
  for (const about of [{ kind: 'landing', why: 'conflict' }, { kind: 'drop', back: { text: 'x', options: [], about: { kind: 'landing', why: 'conflict' } } }]) {
    asks(about);
    await assert.rejects(goals.follow('maker', workflow(run('three', 'true'))), /moved on/);
  }
  assert.equal(settings.ofChat('maker', 'p').workflow!.steps[0]!.id, 'two');
});

test('a level is taken as itself, tests stay asked for, and the tools of the agent come with its next process', async (t) => {
  const { goals, settings, store, open } = world(t);
  settings.change('all', { level: 'balanced' });
  settings.fix('maker', 'p');
  await goals.follow('maker', 'saver');
  assert.deepEqual([goals.wayOf('maker'), settings.helpersOf('maker', 'p').how, settings.of('p').delegation.how], [{ level: 'saver', workflow: null }, 'off', 'any']);
  const start = { toolNames: ['goal_open'], program: 'x' } as never;
  store.chats.change('maker', { start });
  await goals.follow('maker', 'balanced');
  assert.deepEqual(store.chats.get('maker')!.start?.toolNames, [], 'looked at anew');
  const { id } = await open();
  await goals.follow('maker', workflow());
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
});

test('a chat that may call nobody gets helpers for itself once its workflow needs them', async (t) => {
  const { goals, settings } = world(t);
  settings.change('all', { delegation: { ...settings.of('all').delegation, how: 'off' } });
  settings.fix('maker', 'p');
  await goals.follow('maker', workflow({ kind: 'check', id: 'look', does: 'read', who: null, uses: [], fails: 'back', times: 3 }));
  assert.deepEqual([settings.helpersOf('maker', 'p').how, settings.of('p').delegation.how], ['same', 'off']);
});
