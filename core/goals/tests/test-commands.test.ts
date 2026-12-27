import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { isTest, plainTests, stillRed } from '../test-commands.ts';
import { Refused } from '../states.ts';
import { world } from './help.ts';

const asks = (error: unknown) => error instanceof Refused && error.code === 'goal-asks';

test('a command that runs tests is known by its runner, not by a word in it', () => {
  for (const command of ['npm test', 'npm run test:unit', 'cd web && pnpm test', 'node --test test/a.test.js', 'npx vitest run web/chat', 'pytest -k total', 'python -m pytest', 'go test ./...', 'cargo test', './gradlew :app:test', 'CI=1 yarn test'])
    assert.ok(isTest(command), command);
  for (const command of ['npm install', 'cat test/a.test.js', 'git commit -m "npm test is green"', 'ls tests', 'node build.mjs', 'echo go test'])
    assert.ok(!isTest(command), command);
});

test('red is what failed last, unless the same or all of them passed since', () => {
  const run = (command: string, ok: boolean, at: number) => ({ command, ok, at });
  assert.deepEqual(stillRed([run('npm test', false, 1), run('node --test test/new.test.js', true, 2)]), ['npm test'], 'only the one it wrote passes');
  assert.deepEqual(stillRed([run('npm test', false, 1), run('npm test', true, 2)]), []);
  assert.deepEqual(stillRed([run('node --test test/new.test.js', false, 1), run('npm test', true, 2)]), [], 'a test that was red before its code was there');
  assert.deepEqual(stillRed([run('npm test', true, 1), run('npm run test:e2e', false, 2), run('npm test', true, 3)]), ['npm run test:e2e'], 'another suite');
  assert.deepEqual(stillRed([run('npm test | tail -5', true, 2), run('npm test', false, 1), run('npm install', false, 3)]), ['npm test'], 'behind a pipe nobody knows how it ended');
});

test('a project has one plain test command, or it is not guessed', (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'plain-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const put = (name: string, text = '') => writeFileSync(path.join(folder, name), text);
  assert.equal(plainTests(folder), null);
  put('package.json', JSON.stringify({ scripts: { test: 'echo "Error: no test specified" && exit 1' } }));
  assert.equal(plainTests(folder), null, 'what npm itself puts there is none');
  put('package.json', JSON.stringify({ scripts: { test: 'vitest run' } }));
  assert.equal(plainTests(folder), 'npm test');
  put('pnpm-lock.yaml');
  assert.equal(plainTests(folder), 'pnpm test');
  put('Cargo.toml');
  assert.equal(plainTests(folder), null, 'two kinds: that is for the person to say');
  rmSync(path.join(folder, 'package.json'));
  assert.equal(plainTests(folder), 'cargo test');
  mkdirSync(path.join(folder, 'go.mod'));
  put('package.json', 'not json');
  assert.equal(plainTests(folder), 'cargo test', 'what cannot be read says nothing');
});

/** A goal whose agent has to ask, in a project with `npm test`; the scripts end as the files say. */
async function careful(t: Parameters<typeof world>[0], more: Record<string, string> = {}) {
  const its = world(t);
  const { store, write } = its;
  write('package.json', JSON.stringify({ scripts: { test: 'test -e green', ...more } }));
  store.chats.change('maker', { options: { model: null, effort: null, permission: 'ask', fast: false } });
  const { id } = await its.open();
  let seq = 0;
  const tell = (...events: AgentEvent[]) => {
    store.beginRun('maker', 'run');
    store.foldEvents('maker', 0, events.map((event) => ({ seq: ++seq, at: its.clock.now++, event })));
  };
  const permission = (askId: string, command: string, folder?: string) =>
    tell({ type: 'ask', askId, ask: { kind: 'permission', act: { kind: 'run', command, ...(folder && { folder }) }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }] } });
  const answers = (askId: string, choiceId: string, by = 'phone') => store.asks.answer('maker', askId, { kind: 'choice', choiceId }, by, its.clock.now++);
  return { ...its, id, tell, permission, answers, prove: (command: string) => its.goals.prove(id, { kind: 'tests', command }, 'maker') };
}

test('a command the person allowed in this chat proves the goal without another question, and only exactly that one', async (t) => {
  const { prove, permission, answers, row, id, folder } = await careful(t);
  permission('a', 'true');
  await assert.rejects(prove('true'), asks, 'asked, not answered');
  answers('a', 'yes');
  assert.equal((await prove('true')).ok, true);
  await assert.rejects(prove('true '), asks);
  assert.match(row(id).question!.text, /true $/);

  permission('b', 'true');
  answers('b', 'no');
  await assert.rejects(prove('true'), asks, 'the last word counts');
  permission('c', 'false', path.join(folder, '..'));
  answers('c', 'yes');
  await assert.rejects(prove('false'), asks, 'in another folder it is another command');
});

test('what an agent allowed its helper is no yes of the person', async (t) => {
  const { store, goals, open, addChat } = world(t);
  const { id } = await open();
  addChat('helper', 'ask', 'maker');
  goals.join(id, 'helper', 'breaker');
  store.beginRun('helper', 'run');
  store.foldEvents('helper', 0, [{ seq: 1, at: 1, event: { type: 'ask', askId: 'a', ask: { kind: 'permission', act: { kind: 'run', command: 'true' }, fields: [], choices: [{ id: 'yes', allows: true, lasts: 'once' }] } } }]);
  store.asks.answer('helper', 'a', { kind: 'choice', choiceId: 'yes' }, 'the agent of "maker"', 2);
  await assert.rejects(goals.prove(id, { kind: 'tests', command: 'true' }, 'helper'), asks);
});

test('the first check offers the project\'s one test command for every goal: one yes covers it', async (t) => {
  const { goals, prove, row, id, settings, sent, write } = await careful(t);
  await assert.rejects(prove('node --test test/new.test.js'), asks);
  const { question } = row(id);
  assert.deepEqual([question!.options.length, question!.options[0]], [3, 'Use npm test for every goal']);
  goals.answer(id, question!.options[0]!);
  assert.equal(settings.of('p').tests, 'npm test');
  assert.match(sent.at(-1)!.text, /npm test$/);
  const red = await prove('true');
  assert.deepEqual([red.command, red.ok], ['npm test', false], 'it runs in place of what runs no tests');
  write('green', '');
  assert.equal((await prove('npm test')).ok, true);
  // Some of the tests are a command of their own, which this person has not allowed: theirs runs in its place, and they are not called again.
  assert.deepEqual([(await prove('node --test test/new.test.js')).command, row(id).question], ['npm test', null]);
});

test('allowing only the command keeps the project without one, and no keeps both', async (t) => {
  const { goals, prove, row, id, settings, store, sent } = await careful(t);
  await assert.rejects(prove('true'), asks);
  goals.answer(id, row(id).question!.options[2]!);
  assert.deepEqual([settings.of('p').tests, store.settings.get('p', 'agreedCommands')], [null, null]);
  assert.match(sent.at(-1)!.text, /did not agree/);
  await assert.rejects(prove('true'), asks);
  goals.answer(id, row(id).question!.options[1]!);
  assert.deepEqual([settings.of('p').tests, store.settings.get('p', 'agreedCommands')], [null, ['true']]);
  assert.equal((await prove('true')).ok, true);
});

test('the page names what is still red in this round, and offers the project\'s command where nobody was asked', async (t) => {
  const { goals, tell, id, store, prove } = await careful(t);
  store.chats.change('maker', { options: { model: null, effort: null, permission: 'free', fast: false } });
  const ran = (itemId: string, command: string, state: 'ok' | 'failed') => tell({ type: 'act', itemId, act: { kind: 'run', command }, state });
  ran('one', 'npm test', 'failed');
  await prove('test -e a.txt');
  const page = () => goals.page(id);
  assert.deepEqual([(await page()).red, (await page()).offers], [['npm test'], 'npm test']);
  await goals.ready(id, 'maker');
  goals.sendBack(id, 'once more');
  assert.deepEqual((await page()).red, [], 'another round');
});
