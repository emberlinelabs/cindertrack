import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { hostname, tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { inspect } from 'node:util';

import { ReportSchema } from '../../protocol/more-settings.ts';
import { RunError } from '../git/run.ts';
import { Refusal } from '../refusal.ts';
import { forStrangers, reportOn, type Known } from '../report.ts';
import { openStore } from '../store/open.ts';

const known: Known = {
  program: '/Users/mai/apps/cindertrack', data: '/Users/mai/.cindertrack', home: '/Users/mai',
  folders: ['/Users/mai/work/bakery', '/Volumes/Big/bakery two'], names: ['mai', 'Mais-Mac', 'Mai Example', 'Bakery'],
};
const read = (log: string) => forStrangers(log, known);
/** As `console.error` writes it, with one place of ours and one of Node. */
const said = (words: string, error: Error) => {
  error.stack = `${(error.stack ?? '').split('\n    at ')[0]}\n    at landIn (file:///Users/mai/apps/cindertrack/core/goals/land.ts:12:34)\n    at node:internal/process/task_queues:105:5`;
  return `${words} ${inspect(error)}`;
};

test('an error keeps its name and where it came from in our program, and nothing of Node', () => {
  assert.equal(read(said('A shell could not be joined:', new TypeError("Cannot read properties of undefined (reading 'title')"))), [
    "A shell could not be joined: TypeError: Cannot read properties of undefined (reading 'title')", '    at landIn (core/goals/land.ts:12:34)',
  ].join('\n'));
});

test('what another program said stays here: only that it failed, and how, goes out', () => {
  const text = read(said('What was to land broke off:', new RunError('git commit', 'failed', 1, 'on branch raise-for-anna\nerror: src/salaries.ts\nfatal: no')));
  assert.equal(text, "What was to land broke off: RunError: git commit ended with 1: …\n    at landIn (core/goals/land.ts:12:34)\n  why: 'failed',\n  code: 1,");
  assert.equal(read(said('It failed:', new Error('Command failed: git commit -m raise\nfor anna'))).split('\n')[0], 'It failed: Error: Command failed: …');
});

test('what a person wrote and an error quotes stays here', () => {
  for (const wrong of ['raise for anna', '{"a": "raise for anna", b}', '{"a": raise for anna}']) {
    let text = '';
    try {
      JSON.parse(wrong);
    } catch (error) {
      text = read(said('It could not be read:', error as Error));
    }
    assert.match(text, /^It could not be read: SyntaxError: /);
    assert.doesNotMatch(text, /raise|anna/);
  }
  assert.doesNotMatch(read(said('A line:', new Refusal(409, 'x', 'There is no chat “raise for anna” and no "raise".'))), /raise/);
});

test('no folder, file, name, address or key goes out', () => {
  for (const [line, clean] of Object.entries({
    'CinderTrack on http://127.0.0.1:3003, data in /Users/mai/.cindertrack': 'CinderTrack on <address> data in <data>',
    'The last command in /Users/mai/work/bakery failed': 'The last command in <project> failed',
    'Gone: /Volumes/Big/bakery two/src/raise.ts': 'Gone: <project>/…',
    'Gone: /Users/mai/My Letters/to anna.txt': 'Gone: ~/…',
    'It failed: Error: ENOENT: no such file or directory, open \'/Users/mai/.cindertrack/files/abc/to anna.txt\'': 'It failed: Error: ENOENT: no such file or directory, open "…"',
    'It failed: Error: ENOENT: no such file or directory, open \'/Users/mai/.cindertrack/run/abc/state.json\'': 'It failed: Error: ENOENT: no such file or directory, open \'<data>/run/…\'',
    'Cloning git@example.com:mai/bakery.git failed': 'Cloning <address> failed',
    'Cloning https://mai:hunter2@example.com/bakery failed': 'Cloning <address> failed',
    'It failed: Error: getaddrinfo ENOTFOUND git.bakery.example': 'It failed: Error: getaddrinfo ENOTFOUND <address>',
    'A ring did not get through to 100.101.102.103:443, mais-mac.tail1234.ts.net or fd7a:115c:a1e0:ab12:4843:cd96:6265:1': 'A ring did not get through to <address>, <address> or <address>',
    'It took ANTHROPIC_API_KEY=abc and sk-ant-api03-AbC123dEf456GhI789': 'It took ANTHROPIC_API_KEY= <key> and <key>',
    'What was to land in feat/raise-for-anna broke off': 'What was to land in … broke off',
    'These have to be entered again: bakery; hello from Mai Example on Mais-Mac': 'These have to be entered again: …; hello from … on …',
  })) assert.equal(read(line), clean);
});

test('a name within another word is left, and so is a log that says nothing of the person', () => {
  const line = '2026-12-27T10:20:30.123Z An error that nobody caught, so CinderTrack ends: Error: UNIQUE constraint failed: chats.id in main';
  assert.equal(read(line), line);
});

test('of a long log the end is left', () => {
  const lines = read(Array.from({ length: 100 }, (_, at) => `Sentence ${at} broke off`).join('\n')).split('\n');
  assert.equal(lines.length, 40);
  assert.equal(lines.at(-1), 'Sentence 99 broke off');
});

test('the page gets the versions and the cleaned log, and not a word about whose computer it is', async (t) => {
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-report-'));
  const store = openStore('');
  t.after(() => (store.close(), rmSync(folder, { recursive: true, force: true })));
  store.projects.add({ id: 'p', name: 'Bakery', path: folder, missing: false });
  const agents = { installed: () => [{ id: 'claude', version: '2.1.3', path: '/x', signedIn: true }, { id: 'other', version: null, path: null, signedIn: null }], named: async () => [{ id: 'claude', label: 'Claude Code', meters: undefined }] };
  const { routes } = reportOn({ store, agents, data: '/nowhere', person: 'Mai Example', log: () => `Bakery of Mai Example in ${folder}/a.ts on ${hostname()} failed` });
  const { about, log } = ReportSchema.parse((await (routes[0]!.run as unknown as () => Promise<{ body: unknown }>)()).body);
  assert.match(about, /^CinderTrack \d.*\n\S+ \S+ \S+\nNode \d+\.\d+\.\d+\nGit \d.*\nAgents: Claude Code 2\.1\.3, other$/);
  assert.match(log, /^… of … in <project>\/… on (?:…|<address>) failed$/);
});
