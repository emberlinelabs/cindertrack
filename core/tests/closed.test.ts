import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { isClosed, wantsClosed } from '../../adapters/closed.ts';
import type { Act } from '../../protocol/events.ts';
import { chatFolderIn, closedIn } from '../closed.ts';

const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'cindertrack-closed-')));
after(() => rmSync(home, { recursive: true, force: true }));
const data = path.join(home, '.cindertrack');
for (const folder of ['worktrees/w', 'files/c', 'run/r/agent', 'people/ann/data/files/c', 'people/ann/work', 'people/ben/work', '../shop']) mkdirSync(path.join(data, folder), { recursive: true });
writeFileSync(path.join(data, 'door.json'), '');
symlinkSync(path.join(data, 'door.json'), path.join(home, 'shop/way-in'));
const closed = closedIn(data, false);

test('of our own data an agent sees what was given to it, and nothing else, whatever comes later into the folder', () => {
  const at = (...places: string[]) => places.map((place) => isClosed(closed, path.join(data, place)));
  assert.deepEqual(at('door.json', 'cindertrack.db', 'something-new', 'run/r/start.json', 'run', 'people/ann/work', ''), [true, true, true, true, true, true, true]);
  assert.deepEqual(at('worktrees/w', 'worktrees/w/not-yet.ts', 'files/c/given.png', 'loose/chat/made.ts', 'run/r/agent/tmp', 'skills/x/SKILL.md', '../shop', '../.cindertrack-other/x', '..'), Array(9).fill(false));
  assert.equal(isClosed(closed, path.join(home, 'shop/way-in')), true, 'through a link too');
  assert.equal(isClosed([], path.join(data, 'door.json')), false);
});

test('the agents of an invited person see their own part of the owner\'s data, and of that not what is ours', () => {
  const ann = path.join(data, 'people/ann');
  const at = (place: string) => isClosed(closedIn(path.join(ann, 'data'), true), place);
  assert.deepEqual([path.join(data, 'door.json'), path.join(data, 'files/c'), path.join(data, 'people/ben/work'), path.join(ann, 'data/door.json')].map(at), [true, true, true, true]);
  assert.deepEqual([path.join(ann, 'work/project'), path.join(ann, 'data/files/c/x'), home].map(at), [false, false, false]);
});

test('files are refused in every mode, a command that names one where the agent may only read', () => {
  const wants = (act: Act, permission: 'read' | 'plan' | 'ask' | 'free' = 'ask', folder = path.join(home, 'shop')) => wantsClosed(closed, act, { folder, home, permission });
  const run = (command: string): Act => ({ kind: 'run', command });
  for (const act of [{ kind: 'read', path: '~/.cindertrack/door.json' }, { kind: 'read', path: '../.cindertrack/door.json' }, { kind: 'search', query: 'x', where: data }, { kind: 'change', files: [{ path: 'a.ts', how: 'edit' }, { path: path.join(data, 'cindertrack.db'), how: 'edit' }] }] as Act[])
    assert.deepEqual([wants(act), wants(act, 'free')], [true, true], JSON.stringify(act));
  for (const act of [{ kind: 'read', path: 'src/a.ts' }, { kind: 'search', query: 'door.json' }, { kind: 'fetch', address: 'https://x/.cindertrack/door.json' }] as Act[]) assert.equal(wants(act, 'read'), false);
  for (const command of ['cat ~/.cindertrack/door.json', 'cat "$HOME/.cindertrack/door.json"', 'cd ~/.cindertrack && cat door.json', 'head <../.cindertrack/door.json', `grep -r x ${data}/run`]) {
    assert.deepEqual([wants(run(command), 'read'), wants(run(command), 'plan'), wants(run(command), 'ask'), wants(run(command), 'free')], [true, true, false, false], command);
  }
  for (const command of ['ls src/', 'cat ~/.cindertrack/files/c/given.png', 'echo a/b']) assert.equal(wants(run(command), 'read'), false, command);
  assert.equal(wants(run('cat ../../door.json'), 'read', path.join(data, 'worktrees/w')), true);
  // With another account the agent itself lives in our data, and its commands with the person.
  const token = '~/.gemini/token';
  const there = (act: Act) => wantsClosed(closed, act, { folder: path.join(home, 'shop'), home, ownHome: path.join(data, 'accounts/antigravity/a1'), permission: 'read' });
  assert.deepEqual([there({ kind: 'read', path: token }), there({ kind: 'read', path: '~/.cindertrack/door.json' }), there(run(`cat ${token}`)), wants({ kind: 'read', path: token })], [true, true, false, false]);
});

test('of our own data a person is shown what lies in the folder of a chat, and nothing else, whatever comes later into it', () => {
  const at = (place: string) => chatFolderIn(data, path.join(data, place));
  assert.deepEqual(['files/c/cover.png', 'files/c/deep/page.html', 'files/c', 'worktrees/w/src/a.ts', 'loose/c/made.ts'].map(at), ['files/c', 'files/c', 'files/c', 'worktrees/w', 'loose/c'].map((folder) => path.join(data, folder)));
  const shut = [
    'door.json', 'web.key', 'core.log', 'cindertrack.db', 'credits/x', 'machines/x', 'agents/x', 'agent-files/x', 'shells/x', 'browser/x', 'run/r/start.json', 'run/r/log.jsonl', 'run/r/runner.txt',
    // Where agents may work and nobody looks: the way to our tools lies there, with its token.
    'run/r/agent/own/servers.json', 'people/ann/data/files/c/x.png', 'people/ann/work/x', 'skills/x/SKILL.md', 'something-new', 'files', 'worktrees', '', '..', '../shop/files/c',
  ];
  for (const place of shut) assert.equal(at(place), null, place);
});
