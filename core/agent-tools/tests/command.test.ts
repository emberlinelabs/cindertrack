import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import path from 'node:path';
import { test } from 'node:test';

import { runCommand } from '../command.ts';
import { served } from './server.ts';

const cli = path.join(import.meta.dirname, '../../cli.ts');

function shell(words: string[], env: Record<string, string>): Promise<{ code: number; out: string; error: string }> {
  return new Promise((resolve) => {
    execFile(process.execPath, [cli, ...words], { env: { PATH: process.env.PATH, ...env } }, (failure, out, error) => resolve({ code: Number(failure?.code ?? 0), out, error }));
  });
}

test('a goal goes from open to ready in the shell, and the exit code says how it went', async (t) => {
  const { address, token, goals } = await served(t);
  const env = { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token };
  const opened = await shell(['goal', 'open', '--title', 'Faster list', '--wish', 'Make it\nfaster: "now"'], env);
  assert.deepEqual([opened.code, opened.error], [0, '']);
  assert.match(opened.out, /Faster list.*cindertrack goal prove/s);
  assert.doesNotMatch(opened.out, /goal_/, 'it is told the names it can use');
  const refused = await shell(['goal', 'ready'], env);
  assert.deepEqual([refused.code, /still wanted: tests/.test(refused.out)], [1, true]);
  assert.equal((await shell(['goal', 'prove', '--kind', 'tests', '--command', 'true'], env)).code, 0);
  assert.equal((await shell(['goal', 'ready'], env)).code, 0);
  assert.equal((await goals.page(goals.lines()[0]!.id)).wish, 'Make it\nfaster: "now"');
});

test('numbers, lists and switches arrive as what they are', async (t) => {
  const { address, token, goals, asked, openGoal, addChat, offer } = await served(t, { way: { level: 'balanced' } });
  const run = (words: string[], its = token) => runCommand(words, { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: its });
  await openGoal();
  await run(['goal', 'ask', '--question', 'Which?', '--options', 'Old, and slow', '--options=-1']);
  assert.deepEqual(goals.lines()[0]!.question!.options, ['Old, and slow', '-1']);
  await run(['helper', 'start', '--task', 'Look', '--ownFolder']);
  assert.deepEqual(asked[0]!.input, { task: 'Look', ownFolder: true });
  addChat('reader');
  goals.join(goals.lines()[0]!.id, 'reader', 'reader');
  const read = await run(['goal', 'prove', '--kind', 'read', '--text', 'Fine', '--found', '2', '--fixed', '2'], offer('reader'));
  assert.ok(read.ok, read.text);
  assert.match((await run(['goal', 'prove', '--kind', 'read', '--text', 'x', '--found', 'two', '--fixed', '1'])).text, /found/);
});

test('pictures are given by path, or with more as JSON', async (t) => {
  const { address, token, goals, openGoal } = await served(t);
  const run = (words: string[]) => runCommand(words, { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token });
  await openGoal();
  assert.match((await run(['goal', 'ask'])).text, /question is missing/);
  const words = ['goal', 'ask', '--question', 'Which?', '--options', '{"label":"A","picture":"a.png"}', '--options', '{no JSON}', '--pictures', 'now.png'];
  const { ok, text } = await run(words);
  assert.ok(ok, text);
  const { options, pictures } = goals.lines()[0]!.question!;
  assert.deepEqual(options, ['A', '{no JSON}']);
  assert.deepEqual(pictures!.map(({ name, caption }) => [name, caption]), [['now.png', undefined], ['a.png', 'A']]);
  assert.match((await run([])).text, /\[--pictures <path or \{"path","caption"\}>\]…/);
});

test('a wrong call says how it is written; no word speaks of what this chat has not', async (t) => {
  const { address, token } = await served(t);
  const run = (words: string[]) => runCommand(words, { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token });
  for (const words of [[], ['--help'], ['goal'], ['goal', 'dance'], ['helper', 'wait']]) {
    const { ok, text } = await run(words);
    assert.equal(ok, false);
    assert.match(text, /cindertrack goal open --title <text> --wish <text> \[--target <text>\]/);
    assert.match(text, /--kind tests\|measure\|read\|tried\|missing/);
    assert.doesNotMatch(text, /helper (wait|look)|--role|--to /);
  }
  const wrong = await run(['goal', 'open', '--titel', 'x']);
  assert.equal(wrong.ok, false);
  assert.match(wrong.text, /--titel[^]*cindertrack goal open --title/);
  assert.doesNotMatch(wrong.text, /goal ready/, 'only the one that was meant');
});

test('how a helper is started is seen from the list alone: who it is and what has another meaning say what they want', async (t) => {
  const { address, token, asked } = await served(t, { way: { level: 'balanced' } });
  const run = (words: string[]) => runCommand(words, { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token });
  assert.match((await run([])).text, /cindertrack helper start --task <text> \[--provider <agent>\] \[--model <text>\] \[--effort <text>\] \[--name <text>\] .*\[--to <helper id>\]\n/);
  await run(['helper', 'start', '--task', 'Look', '--name', 'Helper A']);
  await run(['helper', 'start', '--task', 'Look', '--name', '「二」']);
  assert.deepEqual(asked.map(({ input }) => (input as { name?: string }).name), ['helper-a', undefined]);
});

test('asked for help, a command says what it does and what each of its words means, and does nothing', async (t) => {
  const { address, token, asked } = await served(t, { way: { level: 'balanced' } });
  const run = (words: string[]) => runCommand(words, { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: token });
  for (const help of ['--help', '-h']) {
    const { ok, text } = await run(['helper', 'start', help]);
    assert.ok(ok, text);
    assert.match(text, /^cindertrack helper start --task <text>[^\n]*\n {2}\S/);
    assert.match(text, /\n {2}--to: Id of a helper you have: goes on with this/);
    assert.doesNotMatch(text, /goal open/, 'only the one that was asked about');
  }
  assert.equal(asked.length, 0);
});

test('without an address, a core or a right it says so in one sentence', async (t) => {
  const { address } = await served(t);
  const nowhere = await shell(['goal', 'ready'], {});
  assert.deepEqual([nowhere.code, nowhere.error], [1, '']);
  assert.match(nowhere.out, /only within a chat/);
  // Port 1 is never listened on.
  const gone = await shell(['goal', 'ready'], { CINDERTRACK_TOOLS: 'http://127.0.0.1:1/mcp', CINDERTRACK_TOKEN: 'x' });
  assert.equal(gone.code, 1);
  assert.match(gone.out, /does not answer/);
  assert.doesNotMatch(gone.out, /ECONNREFUSED|\bat /);
  const stranger = await shell(['goal', 'ready'], { CINDERTRACK_TOOLS: address, CINDERTRACK_TOKEN: 'maker.x' });
  assert.equal(stranger.code, 1);
  assert.match(stranger.out, /token/);
});
