import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent, FileChange } from '../../../protocol/events.ts';
import { newId } from '../../../protocol/ids.ts';
import { newFolder, newRepository, put, read, sh } from '../../git/tests/repositories.ts';
import { systemClock } from '../clock.ts';
import { message, openWorld, until } from './world.ts';

const began: AgentEvent = { type: 'turn-began', turnId: 't{n}' };
const over: AgentEvent = { type: 'turn-over', turnId: 't{n}', how: 'done' };
const person: Step = { step: 'person' };
const never: Step = { step: 'await', command: 'fold' };

/** An agent whose turn is one shell command in the folder of its chat; `tells`: the files it says it changed. */
function works(command: string, tells: string[] = []): Step[] {
  const done = path.join(newFolder('done'), 'done-{n}');
  const files = tells.map((file): FileChange => ({ path: file, how: 'edit' }));
  return [
    began, person, { step: 'process', command: ['sh', '-c', `${command}; : > '${done}'`] }, { step: 'go', file: done },
    ...(files.length > 0 ? [{ type: 'act', itemId: 'a{n}', act: { kind: 'change', files }, state: 'ok' } as const] : []), over,
  ];
}

const go = path.join(newFolder('go'), 'go');
const runsGo = path.join(newFolder('go'), 'runs');
const wrote = path.join(newFolder('done'), 'wrote-{n}');
const format = { kind: 'run', command: 'format' } as const;
const script = {
  runs: [
    began, person, { type: 'act', itemId: 'run{n}', act: format, state: 'running' }, { step: 'process', command: ['sh', '-c', `echo {n} > c.txt; : > '${wrote}'`] }, { step: 'go', file: wrote },
    { type: 'act', itemId: 'run{n}', act: format, state: 'ok' }, { step: 'go', file: runsGo }, over,
  ] satisfies Step[],
  first: works('echo agent > a.txt; echo agent > new.txt'),
  second: works('echo later > a.txt'),
  third: works('echo agent > c.txt'),
  tells: works('echo x > told.txt; echo x > other.txt', ['told.txt']),
  slow: [began, person, { step: 'go', file: go } as const, ...works('echo agent > a.txt').slice(2)],
  hang: [began, person, never],
};

async function begin(t: TestContext) {
  const folder = newRepository({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
  const clock = { ahead: 0 };
  const w = await openWorld(t, script, { clock: { ...systemClock, now: () => Date.now() + clock.ahead } });
  w.store.projects.add({ id: 'r', name: 'R', path: folder, missing: false });
  const chatId = await w.begin('first', { projectId: 'r', message: message('first', 'm1') });
  const plan = async (id = 'm1') => {
    const its = await w.core.turnFiles.plan(chatId, id);
    return its.state === 'list' ? its : assert.fail(JSON.stringify(its));
  };
  const rows = async (id?: string) => (await plan(id)).rows.map(({ path: file, does, ask }) => [file, does, ask]);
  /** Until what a turn left is kept as well. */
  const kept = (count: number) =>
    until(`${count} turns are kept whole`, () => sh(folder, 'for-each-ref', '--format=%(contents)', 'refs/cindertrack').split('\n').filter((line) => line.includes('"over"')).length === count);
  const files = () => Object.fromEntries(fs.readdirSync(folder).filter((name) => name.endsWith('.txt')).map((name) => [name, read(folder, name).trim()]));
  return { w, clock, folder, chatId, plan, rows, kept, files };
}

test('back with the files: what the person saw is done, and what they changed since stays unless they say yes', async (t) => {
  const { w, folder, chatId, plan, rows, kept, files } = await begin(t);
  await kept(1);
  await w.send(chatId, 'second', 'm2');
  await kept(2);
  assert.deepEqual([await rows(), await rows('m2')], [[['a.txt', 'write', null], ['new.txt', 'delete', null]], [['a.txt', 'write', null]]]);
  put(folder, 'new.txt', 'mine\n');
  put(folder, 'b.txt', 'mine\n');
  assert.deepEqual(await rows(), [['a.txt', 'write', null], ['new.txt', 'delete', 'since']]);
  const { token } = await plan();

  const back = { type: 'go-back', chatId, itemId: 'm1', files: true } as const;
  await assert.rejects(w.act(back), { code: 'see-first' });
  put(folder, 'a.txt', 'mine now\n');
  await assert.rejects(w.act({ ...back, agreed: { token } }), { code: 'files-changed' });
  assert.equal(w.said(chatId).length, 2, 'then the chat stays as it is');

  put(folder, 'a.txt', 'later\n');
  const agreed = { token: (await plan()).token };
  await w.act({ ...back, agreed });
  assert.deepEqual([files(), w.said(chatId)], [{ 'a.txt': 'one', 'b.txt': 'mine', 'new.txt': 'mine' }, []]);
  await w.act({ ...back, agreed });
  assert.equal(files()['a.txt'], 'one', 'the same press again does nothing');
});

test('back to a message in the middle: the chat says which files were put back', async (t) => {
  const { w, chatId, plan, kept, files } = await begin(t);
  await kept(1);
  await w.send(chatId, 'second', 'm2');
  await kept(2);
  await w.act({ type: 'go-back', chatId, itemId: 'm2', files: true, agreed: { token: (await plan('m2')).token } });
  assert.deepEqual([files()['a.txt'], w.said(chatId)], ['agent', ['> first']]);
  assert.match(w.of(chatId, 'said').at(-1)!.body.text, /Put back to before that message: a\.txt\./);
});

test('only the files go back: the talk stays, and until something new is said they come back too', async (t) => {
  const { w, folder, chatId, plan, kept, files } = await begin(t);
  await kept(1);
  const act = { type: 'files-back', chatId, itemId: 'm1' } as const;
  await w.act({ ...act, agreed: { token: (await plan()).token } });
  assert.deepEqual([files(), w.said(chatId)], [{ 'a.txt': 'one', 'b.txt': 'one' }, ['> first']]);
  const { wentBack } = w.line(chatId);
  assert.deepEqual([wentBack!.turns, wentBack!.files], [0, true]);

  put(folder, 'a.txt', 'mine\n');
  const back = await w.core.turnFiles.planAgain(chatId);
  assert.ok(back.state === 'list');
  assert.deepEqual(back.rows.map(({ path: file, ask }) => [file, ask]), [['a.txt', 'since'], ['new.txt', null]], 'what the person wrote since is asked about');
  await w.act({ type: 'back-undo', chatId, at: wentBack!.at, files: true, agreed: { token: back.token } });
  assert.deepEqual([files(), w.line(chatId).wentBack], [{ 'a.txt': 'mine', 'b.txt': 'one', 'new.txt': 'agent' }, undefined]);
});

test('going back is undone step by step: the talk, the files and what the agent remembers', async (t) => {
  const { w, chatId, plan, kept, files } = await begin(t);
  await kept(1);
  await w.send(chatId, 'second', 'm2');
  await kept(2);
  const { agentSession, resumeFrom } = w.chat(chatId);
  await w.act({ type: 'go-back', chatId, itemId: 'm2', files: true, agreed: { token: (await plan('m2')).token } });
  const first = w.line(chatId).wentBack!;
  assert.deepEqual([first.turns, first.files, w.said(chatId)], [1, true, ['> first']]);
  await w.act({ type: 'go-back', chatId, itemId: 'm1', files: false });
  assert.deepEqual([w.line(chatId).wentBack!.turns, w.said(chatId)], [1, []]);

  await w.act({ type: 'back-undo', chatId, at: w.line(chatId).wentBack!.at, files: false });
  assert.deepEqual([w.said(chatId), w.line(chatId).wentBack], [['> first'], first]);
  await w.restart();
  const again = await w.core.turnFiles.planAgain(chatId);
  const undo = { type: 'back-undo', chatId, at: first.at, files: true, agreed: { token: again.state === 'list' ? again.token : '' } } as const;
  await w.act(undo);
  await w.act(undo);
  assert.deepEqual([files()['a.txt'], w.said(chatId), w.line(chatId).wentBack], ['later', ['> first', '> second'], undefined]);
  assert.deepEqual([w.chat(chatId).agentSession, w.chat(chatId).resumeFrom], [agentSession, resumeFrom]);
  assert.equal(w.store.findWords('second', 5).length, 1, 'the search knows its words again');
});

test('once something new was said, a going back stays', async (t) => {
  const { w, chatId, kept } = await begin(t);
  await kept(1);
  await w.act({ type: 'go-back', chatId, itemId: 'm1', files: false });
  const { at } = w.line(chatId).wentBack!;
  await w.send(chatId, 'second', 'm2');
  await kept(2);
  assert.equal(w.line(chatId).wentBack, undefined);
  await assert.rejects(w.act({ type: 'back-undo', chatId, at, files: false }), { code: 'moved-on' });
  assert.deepEqual(w.said(chatId), ['> second']);
});

test('a new chat in a folder of its own from a message in the middle has the files as they were then, uncommitted ones too', async (t) => {
  const { w, folder, chatId, kept, files } = await begin(t);
  await kept(1);
  await w.send(chatId, 'second', 'm2');
  await kept(2);
  sh(folder, 'add', '.');
  sh(folder, 'commit', '-qm', 'all of it');
  const newChatId = newId();
  await w.act({ type: 'branch', chatId, itemId: 'm2', newChatId, ownFolder: true });
  const own = w.line(newChatId).folder;
  assert.deepEqual([read(own, 'a.txt'), read(own, 'new.txt'), read(own, 'b.txt')], ['agent\n', 'agent\n', 'one\n']);
  assert.match(sh(own, 'status', '--porcelain'), /M a\.txt\n\?\? new\.txt/);
  assert.equal(files()['a.txt'], 'later', 'the folder of the first chat is not touched');
});

test('a turn that ended while no core was there is not taken for all that changed since: its files are asked about', async (t) => {
  const { w, clock, folder, chatId, rows, kept } = await begin(t);
  await kept(1);
  await w.send(chatId, 'slow', 'm2');
  await until('it runs', () => w.chat(chatId).turnId);
  await w.restart(async () => {
    fs.writeFileSync(go, '');
    await until('it wrote', () => read(folder, 'a.txt') === 'agent\n' && fs.readFileSync(path.join(w.home, 'run', w.runs()[0]!, 'log.jsonl'), 'utf8').split('turn-over').length === 3);
    put(folder, 'b.txt', 'mine\n');
    clock.ahead = 60_000;
  });
  await w.turns(chatId, 2);
  assert.deepEqual(await rows('m2'), [['b.txt', 'write', 'unsure']], 'what the person did is never undone without a word');
});

test('what a command changed is the chat\'s when nobody else worked in the folder in that turn, and not the person\'s from before', async (t) => {
  const { w, folder, chatId, kept } = await begin(t);
  await kept(1);
  const mine = () => w.store.deeds(folder, 0).filter((deed) => deed.chatId === chatId).map((deed) => path.relative(fs.realpathSync(folder), deed.path)).sort();
  assert.deepEqual(mine(), ['a.txt', 'new.txt']);
  const { counts } = w.of(chatId, 'turn')[0]!.body;
  assert.deepEqual(counts!.map(({ path: file, added, removed }) => [path.relative(fs.realpathSync(folder), file), added, removed]), [['a.txt', 1, 1], ['new.txt', 1, 0]]);
  assert.deepEqual(w.store.deedsSince(0), [], 'a goal still asks about them before it lands them');
  put(folder, 'b.txt', 'mine\n');
  await w.send(chatId, 'second', 'm2');
  await kept(2);
  assert.deepEqual(mine(), ['a.txt', 'new.txt'], 'the person changed b.txt before the turn');

  const other = await w.begin('hang', { projectId: 'r' });
  await until('it works', () => w.chat(other).turnId);
  await w.send(chatId, 'third', 'm3');
  await kept(3);
  assert.deepEqual(mine(), ['a.txt', 'new.txt'], 'c.txt may be of either');
  w.store.rewind(chatId, 'm1');
  assert.deepEqual(mine(), [], 'what was taken back is not of the chat any more');
});

test('a file that a command changed is named with the turn; one that changed while none ran is only counted, and so is all of it beside another agent', async (t) => {
  const { w, folder, chatId, kept } = await begin(t);
  await kept(1);
  await w.send(chatId, 'runs', 'm2');
  await until('the command is over', () => w.of(chatId, 'act').find(({ body }) => body.act.kind === 'run' && body.endedAt !== null));
  const { endedAt } = w.of(chatId, 'act').at(-1)!.body;
  await until('long after it', () => Date.now() > endedAt! + 2500);
  put(folder, 'b.txt', 'mine\n');
  fs.writeFileSync(runsGo, '');
  await kept(2);
  const cameOf = () => {
    const { counts = [], others } = w.of(chatId, 'turn').at(-1)!.body;
    return [counts.filter(({ how }) => how).map(({ path: file, how, added, removed }) => [path.basename(file), how, added, removed]), others];
  };
  assert.deepEqual(cameOf(), [[['c.txt', 'new', 1, 0]], 1]);
  const side = newId();
  await w.act({ type: 'branch', chatId, itemId: null, newChatId: side, beside: true });
  await w.act({ type: 'send', chatId: side, message: message('hang'), beside: true });
  await until('the question beside it is at work', () => w.chat(side).turnId);
  assert.deepEqual(w.store.othersAtWork(chatId, 0), [], 'it may only read');
  const other = await w.begin('hang', { projectId: 'r' });
  await until('it works', () => w.chat(other).turnId);
  await w.send(chatId, 'runs', 'm3');
  await kept(3);
  assert.deepEqual(cameOf(), [[], 1], 'c.txt may be of either');
});

test('what the agent said that it changed is not noted twice', async (t) => {
  const { w, folder, chatId, kept } = await begin(t);
  await w.send(chatId, 'tells', 'm2');
  await kept(2);
  assert.deepEqual(w.store.deeds(folder, 0).map((deed) => deed.path).sort(), [...['a.txt', 'new.txt', 'other.txt'].map((name) => path.join(fs.realpathSync(folder), name)), path.join(w.chat(chatId).folder, 'told.txt')].sort());
});

test('while another chat works in the same folder no file is moved', async (t) => {
  const { w, chatId, plan, kept, files } = await begin(t);
  await kept(1);
  const other = await w.begin('hang', { projectId: 'r' });
  await until('it works', () => w.chat(other).turnId);
  await assert.rejects(w.act({ type: 'go-back', chatId, itemId: 'm1', files: true, agreed: { token: (await plan()).token } }), { code: 'busy', text: /"hang"/ });
  assert.equal(files()['a.txt'], 'agent');
});
