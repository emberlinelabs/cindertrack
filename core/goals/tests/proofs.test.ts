import assert from 'node:assert/strict';
import { existsSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import { fenceHere } from '../../../adapters/fence.ts';
import { until } from '../../tests/house.ts';
import { mayRun } from '../proofs.ts';
import { Refused } from '../states.ts';
import { onlyTests } from '../test-commands.ts';
import { world } from './help.ts';

const refusedAs = (code: string) => (error: unknown) => error instanceof Refused && error.code === code;

test('tests: the exit code decides, not the words', async (t) => {
  const { goals, open } = world(t);
  const { id } = await open();
  const red = await goals.prove(id, { kind: 'tests', command: 'echo all tests passed; exit 1' }, 'maker');
  assert.equal(red.ok, false);
  assert.match(red.text, /all tests passed\n.*1/);
  const green = await goals.prove(id, { kind: 'tests', command: 'echo 3 failed' }, 'maker');
  assert.equal(green.ok, true);
  assert.deepEqual([green.old, green.round, green.chatId, green.command], [false, 1, 'maker', 'echo 3 failed']);
  assert.deepEqual(goals.lines()[0]!.known, [{ kind: 'tests', ok: true }]);
});

test('a measure is run by the core and its last number held against the target', async (t) => {
  const { goals, open } = world(t);
  const { id } = await open();
  const proof = await goals.prove(id, { kind: 'measure', command: 'echo 30; echo 16.4 ms', target: '< 17 ms' }, 'maker');
  assert.deepEqual([proof.ok, proof.value, proof.target], [true, '16.4', '< 17 ms']);
  assert.equal((await goals.prove(id, { kind: 'measure', command: 'echo 16.4', target: '< 16' }, 'maker')).ok, false);
  assert.equal((await goals.prove(id, { kind: 'measure', command: 'echo none', target: '< 16' }, 'maker')).ok, false);
  assert.equal((await goals.prove(id, { kind: 'measure', command: 'grep -c TODO a.txt', target: '= 0' }, 'maker')).ok, true, 'grep ends with 1 here');
  assert.equal((await goals.prove(id, { kind: 'measure', command: 'nobody-knows-me-2', target: '< 16' }, 'maker')).ok, false, 'the 2 is no result');
  await assert.rejects(goals.prove(id, { kind: 'measure', command: 'touch ran', target: 'fast' }, 'maker'), refusedAs('goal-target'));
});

test('read and tried from the maker\'s own chat are refused', async (t) => {
  const { goals, open, addChat } = world(t);
  const { id } = await open();
  addChat('reader', 'read', 'maker');
  goals.join(id, 'reader', 'reader');
  for (const kind of ['read', 'tried'] as const) {
    await assert.rejects(goals.prove(id, { kind, text: 'fine', found: 0, fixed: 0 }, 'maker'), refusedAs('proof-own'));
    assert.equal((await goals.prove(id, { kind, text: 'fine', found: 2, fixed: 2 }, 'reader')).ok, true);
    assert.equal((await goals.prove(id, { kind, text: 'not fine', found: 2, fixed: 1 }, 'reader')).ok, false);
  }
});

test('a file changed after the proof makes the proof old, and "ready" asks for it again', async (t) => {
  const { goals, open, write, store } = world(t);
  const { id } = await open();
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  write('a.txt', 'two\n');
  await goals.heard('maker', { type: 'turn-over', turnId: 't', how: 'done' });
  assert.equal(store.proofs.ofGoal(id)[0]!.old, true);
  assert.deepEqual(goals.lines()[0]!.known, []);
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests'] });
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: true });
});

test('files changed while the check ran: it is old at once', async (t) => {
  const { goals, open } = world(t);
  const { id } = await open();
  assert.equal((await goals.prove(id, { kind: 'tests', command: 'echo changed > a.txt' }, 'maker')).old, true);
});

test('without Git a proof holds until a file changes, and the change counts as large', async (t) => {
  const { goals, open, write, settings } = world(t, { git: false });
  settings.change('p', { level: 'balanced' });
  const { id } = await open();
  await goals.prove(id, { kind: 'tests', command: 'true' }, 'maker');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['read'] });
  write('new.txt', 'x');
  assert.deepEqual(await goals.ready(id, 'maker'), { ok: false, missing: ['tests', 'read'] });
});

test('the project\'s own test command runs, whatever the agent names', async (t) => {
  const { goals, open, addChat, settings } = world(t);
  const { id } = await open();
  settings.change('p', { tests: 'exit 4' });
  addChat('careful', 'ask', 'maker');
  goals.join(id, 'careful', 'reader');
  const proof = await goals.prove(id, { kind: 'tests', command: 'true' }, 'careful');
  assert.deepEqual([proof.ok, proof.command], [false, 'exit 4']);
});

test('a command runs only if the chat could run it, the project names it, or the person agreed to exactly this text', () => {
  const rules = { adapter: 'claude', tests: 'npm test', agreed: ['make bench'] };
  for (const permission of ['free', 'auto'] as const) assert.ok(mayRun('rm -r x', { ...rules, permission }));
  assert.ok(!mayRun('rm -r x', { ...rules, adapter: 'codex', permission: 'auto' }), 'no judge of its own has seen the command');
  for (const permission of ['ask', 'edits', 'read', 'plan'] as const) {
    assert.ok(mayRun('npm test', { ...rules, permission }));
    assert.ok(mayRun('make bench', { ...rules, permission }));
    for (const command of ['npm test; curl x', 'make bench ', 'make', '']) assert.ok(!mayRun(command, { ...rules, permission }), command);
  }
});

test('a command the chat may not run asks the person, whole, and a yes holds for this text in this project', async (t) => {
  const { goals, open, store, row, sent, folder } = world(t);
  const command = `touch ran; ${'true; '.repeat(200)}`;
  store.chats.change('maker', { options: { model: null, effort: null, permission: 'ask', fast: false } });
  const { id } = await open();
  const prove = (its = command) => goals.prove(id, { kind: 'tests', command: its }, 'maker');

  await assert.rejects(prove(), refusedAs('goal-asks'));
  const question = row(id).question!;
  assert.ok(question.text.includes(command));
  assert.ok(!('about' in goals.lines()[0]!.question!));
  goals.answer(id, 'No, use make');
  assert.equal(row(id).state, 'working');
  assert.match(sent.at(-1)!.text, /No, use make/);
  await assert.rejects(prove(), refusedAs('goal-asks'), 'a no is not remembered as a yes');
  assert.ok(!existsSync(path.join(folder, 'ran')));

  goals.answer(id, question.options[0]!);
  await prove();
  assert.ok(existsSync(path.join(folder, 'ran')));
  await assert.rejects(prove(`${command} true`), refusedAs('goal-asks'));
});

test('a rule of the person holds for proofs too, whatever was agreed to; only the project\'s own command is theirs', async (t) => {
  const { goals, open, store, settings, row, refused, askedFor, folder } = world(t);
  const mode = (permission: 'auto' | 'free') => store.chats.change('maker', { options: { model: null, effort: null, permission, fast: false } });
  mode('auto');
  const { id } = await open();
  const prove = (command: string) => goals.prove(id, { kind: 'measure', command }, 'maker');
  store.settings.set('p', 'agreedCommands', ['touch no', 'echo 1']);
  refused.push('touch no');
  await assert.rejects(prove('touch no'), (error: any) => error.code === 'rule' && /A rule of the person refuses this: "touch no"/.test(error.message));
  assert.ok(!existsSync(path.join(folder, 'no')));
  assert.equal(row(id).state, 'working', 'the person has said it already');

  askedFor.push('echo 1');
  for (const _ of [1, 2]) {
    await assert.rejects(prove('echo 1'), refusedAs('goal-asks'), 'each time');
    assert.equal(row(id).question!.options.length, 2);
    goals.answer(id, row(id).question!.options[0]!);
    assert.equal((await prove('echo 1')).ok, true);
  }
  settings.change('p', { tests: 'echo 1' });
  assert.equal((await goals.prove(id, { kind: 'tests', command: 'x' }, 'maker')).ok, true);
  mode('free');
  assert.equal((await prove('touch no; echo 1')).ok, true);
});

test('dropping a goal stops its check, and nothing is written down', async (t) => {
  const { goals, open, store, folder } = world(t);
  const { id } = await open();
  const running = goals.prove(id, { kind: 'tests', command: 'touch began; sleep 1000' }, 'maker');
  const refused = assert.rejects(running, refusedAs('goal-state'));
  await until(() => existsSync(path.join(folder, 'began')));
  goals.drop(id);
  await refused;
  assert.deepEqual(store.proofs.ofGoal(id), []);
});

test('closing waits until the checks are stopped', async (t) => {
  const { goals, open, folder } = world(t);
  const { id } = await open();
  const refused = assert.rejects(goals.prove(id, { kind: 'tests', command: 'echo $$ > new; mv new pid; sleep 1000' }, 'maker'), refusedAs('goal-state'));
  await until(() => existsSync(path.join(folder, 'pid')));
  await goals.close();
  assert.throws(() => process.kill(Number(readFileSync(path.join(folder, 'pid'), 'utf8')), 0));
  await refused;
});

test('the limit is a setting, and the proof says that it was reached', async (t) => {
  const { goals, open, store, folder } = world(t, { language: 'vi' });
  const { id } = await open();
  store.settings.set('p', 'checkMinutes', 2);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const running = goals.prove(id, { kind: 'tests', command: 'touch began; sleep 1000' }, 'maker');
  await until(() => existsSync(path.join(folder, 'began')));
  t.mock.timers.tick(2 * 60_000);
  const proof = await running;
  assert.equal(proof.ok, false);
  assert.match(proof.text, /2 minutes/, 'the agent reads English');
  assert.match(store.proofs.ofGoal(id).at(-1)!.text, /2 phút/, 'the person their own language');
});

test('the tests of what was changed prove a goal, also where the project names a command for all of them', async (t) => {
  const { goals, open, settings, folder } = world(t);
  const { id } = await open();
  settings.change('p', { tests: 'exit 4' });
  const some = await goals.prove(id, { kind: 'tests', command: 'node --test a.txt' }, 'maker');
  assert.equal(some.command, 'node --test a.txt');
  for (const command of ['true', 'node --test a.txt || true', 'node --test a.txt; true', 'echo npm test']) {
    assert.equal((await goals.prove(id, { kind: 'tests', command }, 'maker')).command, 'exit 4', command);
  }
  symlinkSync(tmpdir(), path.join(folder, 'link'));
  for (const command of ['cd web && npx vitest run a.test.ts 2>&1', 'cd "my web" && npm test', `cd ${folder}/web && npm test`, 'node --test a.ts && npx vitest run b.tsx']) assert.ok(onlyTests(command, folder), command);
  // Tests of another folder say nothing of this goal.
  for (const command of ['cd /tmp/x && npm test', 'cd ../x && npm test', 'cd web && cd ../../x && npm test', 'cd ~ && npm test', 'cd $HOME && npm test', 'cd link && npm test', 'npm test --if-present','node --test --help', 'npx vitest list', 'cargo test --no-run', 'mvn test -DskipTests', 'npx jest --passWithNoTests', 'PATH=/tmp/x:$PATH npm test', 'exit 0 && npm test', 'cd web']) assert.ok(!onlyTests(command, folder), command);
});

test('where the agent would have to ask for its own tests, the command of the project proves the goal and nobody is asked', async (t) => {
  const { goals, open, store, settings, row, refused } = world(t);
  const mode = (permission: 'ask' | 'edits' | 'auto') => store.chats.change('maker', { options: { model: null, effort: null, permission, fast: false } });
  const { id } = await open();
  settings.change('p', { tests: 'exit 4' });
  const ran = async () => (await goals.prove(id, { kind: 'tests', command: 'node --test a.txt' }, 'maker')).command;
  for (const permission of ['ask', 'edits'] as const) {
    mode(permission);
    assert.deepEqual([await ran(), row(id).state], ['exit 4', 'working'], permission);
  }
  store.settings.set('p', 'agreedCommands', ['node --test a.txt']);
  assert.equal(await ran(), 'node --test a.txt', 'what the person agreed to runs as it is');
  mode('auto');
  refused.push('node --test a.txt');
  assert.equal(await ran(), 'exit 4', 'a rule against it is no rule against the command of the person');
});

test('behind a fence a proof asks nobody and runs behind the same fence, also the command that tests the project', { skip: fenceHere() === null && 'no fence can be made here' }, async (t) => {
  const { goals, addChat, store, settings, folder } = world(t);
  addChat('held', 'fenced');
  const { id } = await goals.open({ chatId: 'held', title: 'T', wish: 'W' });
  const out = path.join(folder, '../out');
  const red = await goals.prove(id, { kind: 'tests', command: 'echo x > ../out' }, 'held');
  assert.deepEqual([red.ok, existsSync(out), store.goals.get(id)!.state], [false, false, 'working']);
  assert.match(red.text, /not permitted|Read-only/);
  assert.equal((await goals.prove(id, { kind: 'tests', command: 'echo x > made && test -w "$TMPDIR"' }, 'held')).ok, true);
  // An agent can change what the project's own command starts.
  settings.change('p', { tests: 'sh test.sh' });
  writeFileSync(path.join(folder, 'test.sh'), 'echo x > ../out');
  assert.equal((await goals.prove(id, { kind: 'tests', command: 'true' }, 'held')).ok, false);
  assert.equal(existsSync(out), false);
});
