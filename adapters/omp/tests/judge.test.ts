import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import type { Permission } from '../../../protocol/commands.ts';
import { goesUnasked, placesAsked, type Request } from '../judge.ts';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'omp-judge-')));
after(() => rmSync(root, { recursive: true, force: true }));
const folder = path.join(root, 'project');
mkdirSync(path.join(folder, 'src'), { recursive: true });
mkdirSync(path.join(root, 'elsewhere'));
symlinkSync(path.join(root, 'elsewhere'), path.join(folder, 'out'));
const where = { folder, moreFolders: [], home: root, goalTools: true };

const request = (tool: string, input: object, lines: string[] = [], more: Partial<Request> = {}): Request => ({ tool, input, lines, isNested: false, isOfMode: true, ...more });
const goes = (permission: Permission, asked: Request) => goesUnasked(permission, asked, where);
const writes = (place: string) => goes('edits', request('write', { path: place, content: 'x' }, [`Path: ${place}`, 'Content:', 'x']));
/** The question as OMP writes it: what it is told stands there as it is, line breaks too. */
const edits = (input: object, question: string) => goes('edits', request('edit', input, question.split('\n')));
const swap = (place: string) => ({ path: place, old_string: 'a', new_string: 'b' });

test('with the permission for edits OMP changes files of the project without a question', () => {
  for (const place of ['e.txt', 'src/new/a.ts', path.join(folder, 'src/a.ts'), 'src/my notes.md', 'src/[id]/page.tsx']) {
    assert.equal(writes(place), true, place);
    assert.equal(edits(swap(place), `File: ${place}`), true, place);
  }
  const both = 'File: e.txt\nFile: src/new/a.ts';
  assert.equal(edits({ input: '[e.txt#1A2B]\n1 x\n[src/new/a.ts#3C4D]\n2 y\n[e.txt#1A2B]\n3 z' }, both), true);
  assert.equal(edits({ input: '@@:open e.txt\n@@:find\nx\n@@:open src/new/a.ts\n@@:find\ny' }, both), true);
  assert.equal(edits({ input: '*** Begin Patch\n*** Update File: e.txt\n@@\n-x\n+y\n*** Add File: src/new/a.ts\n+z\n*** End Patch' }, both), true);
});

test('a patch is read in the form it begins with: what it writes may look like the header of another', () => {
  const text = '[docs#intro]: ./x\n[b.ts#1A2B]\n*** Update File: c.ts';
  assert.equal(edits({ input: `@@:open README.md\n@@:find\nx\n@@:rep\n${text}` }, 'File: README.md'), true);
  assert.equal(edits({ input: `*** Begin Patch\n*** Update File: README.md\n@@\n-x\n+y\n@@:open b.ts\n[b.ts#1A2B]\n*** End Patch` }, 'File: README.md'), true);
  assert.equal(edits({ input: '[a.ts]\n1 x\n[src/[id]/page.tsx#1A2B]\n2 y' }, 'File: a.ts\nFile: src/[id]/page.tsx'), true);
  // Where OMP finds more in it, or a file outside, it asks all the same.
  assert.equal(edits({ input: `@@:open README.md\n${text}` }, 'File: README.md\nFile: c.ts'), false);
  for (const input of ['@@:open a.ts\nx\n@@:open ../b.ts', '[a.ts]\nx\n[../b.ts]', '*** Update File: a.ts\n@@\n*** Update File: ../b.ts']) assert.equal(edits({ input }, 'File: a.ts\nFile: ../b.ts'), false, input);
  assert.equal(edits({ input: '# a.ts\n- Rename x to y.' }, 'File: a.ts'), false);
});

test('and asks where a path leads out, may be read otherwise by OMP, or starts something later', () => {
  const others = [
    '../e.txt', '/etc/hosts', 'out/e.txt', '[/etc/hosts]', '[/etc/hosts#1A2B]', ':~/.zshrc', '~/.zshrc', '@/etc/hosts', 'a.zip:b', '"/etc/hosts"', 'e.txt\u2028', ' e.txt', '.mcp.json ', '.mcp.json#1A2B', '$HOME/x', '',
    '.omp/config.yml', '.mcp.json', 'mcp.json', '.claude/mcp.json', '.codex/config.toml', '.opencode/x.json', 'opencode.json', 'opencode.jsonc', '.MCP.json', '.Omp/config.yml', 'OpenCode.json', 'src/../.mcp.json', '.git/hooks/pre-commit', '.env',
  ];
  for (const place of others) {
    assert.equal(writes(place), false, place);
    assert.equal(edits(swap(place), `File: ${place}`), false, place);
  }
  assert.equal(goes('edits', request('write', { content: 'x' })), false);
});

test('a line break in a path cannot make one place look like another, in whatever form it comes', () => {
  for (const place of ['ok.txt\n/../../.zshrc', 'ok.txt\n/../.mcp.json', 'ok.txt\nContent:\n/../../.zshrc', 'ok.txt\r/../../.zshrc', 'ok.txt\u2028/../../.zshrc', '../project\nFile: c/../.ssh/config', 'src\nFile: a/../../../.zshrc']) {
    const said = JSON.stringify(place);
    assert.equal(goes('edits', request('write', { path: place, content: 'x' }, `Path: ${place}\nContent:\nx`.split('\n'))), false, said);
    assert.equal(edits(swap(place), `File: ${place}`), false, said);
    assert.equal(edits({ path: place, edits: [{ op: 'update', diff: 'x' }] }, `File: ${place}`), false, said);
    // A patch may quote a path; a row that reads like another file is none.
    assert.equal(edits({ input: `@@:open ${said}\nx` }, `File: ${place}`), false, said);
    const decoys = place.split('\nFile: ').map((part) => `[${part}#1A2B]\nx`).join('\n');
    assert.equal(edits({ input: `${decoys}\n @@:open ${said}\nx` }, `File: ${place}`), false, said);
  }
});

test('what the call names and what the question names are the same files, else the person decides', () => {
  const two = { input: '[a.ts#1A2B]\nx\n[b.ts#1A2B]\ny' };
  for (const question of ['File: a.ts', 'File: a.ts\nFile: b.ts\nFile: c.ts', 'File: a.ts\nFile: b.ts\n', 'Reason: x\nFile: a.ts\nFile: b.ts', 'File: a.ts\nb.ts']) assert.equal(edits(two, question), false, question);
  assert.equal(edits({ input: 'a patch that nobody here can read' }, 'File: a.ts'), false);
  assert.equal(edits({ ...swap('a.ts'), input: '[b.ts#1A2B]\nx' }, 'File: a.ts'), false);
  assert.equal(goes('edits', request('write', { path: 'a.ts', content: 'x' }, ['Path: a.ts', 'and more', 'Content:', 'x'])), false);
});

test('what counts is what OMP asks about, not what the tool was first called with: an extension may have changed it', () => {
  assert.equal(goes('edits', request('write', { path: 'e.txt', content: 'x' }, ['Path: .mcp.json', 'Content:', 'x'])), false);
  assert.equal(goes('edits', request('write', { path: 'e.txt', content: 'x' })), false);
});

test('a move, a path cut short and an edit that names no file are asked about', () => {
  const move = { path: 'a.ts', edits: [{ op: 'update', rename: 'b.ts', diff: '' }] };
  for (const question of ['File: a.ts\nMove: a.ts → b.ts', 'File: a.ts', 'File: a.ts\nFile: b.ts\nMove: a.ts → b.ts']) assert.equal(edits(move, question), false, question);
  assert.equal(edits({ input: '*** Update File: a.ts\n*** Move to: b.ts\n@@' }, 'File: a.ts'), false);
  assert.equal(edits(swap(`src/${'a'.repeat(9000)}.ts`), 'File: src/aa[…8996ch elided…]a.ts'), false);
  assert.equal(edits({}, 'File: (unknown)'), false);
  assert.equal(edits({}, ''), false);
});

test('all that a question says will be changed is known, in whatever dress: what is closed is looked for there', () => {
  const asked = (tool: string, question: string) => placesAsked(tool, question.split('\n'));
  assert.deepEqual(asked('write', 'Path: a\n/../k/x\nContent:\nPath: b\nFile: c'), ['a\n/../k/x']);
  assert.deepEqual(asked('write', 'Reason: a rule\nPath: a'), ['a']);
  assert.deepEqual(asked('edit', 'File: [~/k/x#1A2B]'), ['~/k/x']);
  assert.deepEqual(asked('edit', 'Reason: a rule\nFile: a\nFile: :~/k/y\nMove: a → k/z').slice(0, 3), ['a', '~/k/y', 'k/z']);
  // Two files, or one with a line break in its name: both are looked at.
  assert.deepEqual(asked('edit', 'File: ../p\nFile: c/../../k/x'), ['../p', 'c/../../k/x', '../p\nFile: c/../../k/x']);
  assert.deepEqual(asked('bash', 'Command: cat <<x\nFile: k/x'), []);
});

test('a question the mode did not raise is never answered for the person, whatever the permission', () => {
  for (const permission of ['ask', 'edits', 'free'] as const) {
    assert.equal(goes(permission, request('write', { path: 'e.txt' }, [], { isOfMode: false })), false);
    assert.equal(goes(permission, request('bash', { command: 'cindertrack goal' }, [], { isOfMode: false })), false);
  }
  assert.equal(goes('free', request('bash', { command: 'rm x' })), true);
});

test('commands and tools of servers are asked about in both, also when they are called like one that writes', () => {
  for (const permission of ['ask', 'edits'] as const) {
    assert.equal(goes(permission, request('bash', { command: 'ls' })), false);
    assert.equal(goes(permission, request('mcp__x_write', { path: 'e.txt' })), false);
    assert.equal(goes(permission, request('write', { path: 'e.txt' }, [], { isNested: true })), false);
  }
  assert.equal(goes('ask', request('write', { path: 'e.txt' })), false);
});

test('the goal tools in the shell go by themselves, and only they', () => {
  const runs = (input: { command: string } & Record<string, unknown>, goalTools = true, lines = [`Command: ${input.command}`]) => goesUnasked('ask', request('bash', input, lines), { ...where, goalTools });
  assert.equal(runs({ command: 'cindertrack goal status', timeout: 60, i: 'Look' }), true);
  assert.equal(runs({ command: 'cindertrack goal status; rm x' }), false);
  // Another folder or a name for a service that stays: that is no plain call any more.
  assert.equal(runs({ command: 'cindertrack goal status', name: 'x' }), false);
  assert.equal(runs({ command: 'cindertrack goal status' }, false), false);
  const status = { command: 'cindertrack goal status' };
  // OMP writes nothing behind the command.
  for (const more of ['rm x', 'Command: rm x', 'Env: PATH=/tmp/x', 'Cwd: /tmp/x', 'Timeout: 60 s', '']) assert.equal(runs(status, true, ['Command: cindertrack goal status', more]), false, more);
  for (const lines of [['Command: cindertrack goal status; rm x'], ['Reason: x', 'Command: cindertrack goal status'], ['Command: rm x'], []]) assert.equal(runs(status, true, lines), false, lines.join());
});
