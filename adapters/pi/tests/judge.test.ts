import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import type { Permission } from '../../../protocol/commands.ts';
import { mayGo } from '../judge.ts';

const root = realpathSync(mkdtempSync(path.join(os.tmpdir(), 'pi-judge-')));
after(() => rmSync(root, { recursive: true, force: true }));
const folder = path.join(root, 'project');
const beside = path.join(root, 'beside');
const second = path.join(root, 'second');
for (const made of [folder, beside, second, path.join(folder, 'src'), path.join(folder, '.git')]) mkdirSync(made);
writeFileSync(path.join(beside, 'secret'), '');
symlinkSync(beside, path.join(folder, 'way-out'));
symlinkSync(path.join(beside, 'not-yet'), path.join(folder, 'dangling'));
symlinkSync(path.join(folder, '.git'), path.join(folder, 'git-link'));

const where = { folder, moreFolders: [second], skills: [], home: beside, goalTools: true };
const goes = (permission: Permission, tool: string, input: unknown) => mayGo(permission, tool, input, where);

test('the table of the three modes', () => {
  const table: [string, unknown, boolean, boolean][] = [
    ['read', { path: 'src/a.ts' }, true, true],
    ['ls', {}, true, true],
    ['grep', { pattern: 'x', path: 'src' }, true, true],
    ['find', { pattern: '**/*.ts' }, true, true],
    ['read', { path: '/etc/hosts' }, false, false],
    ['find', { pattern: '../**' }, false, false],
    ['write', { path: 'src/new/deep.ts' }, false, true],
    ['edit', { path: path.join(second, 'a.ts') }, false, true],
    ['write', { path: '../beside/a' }, false, false],
    ['bash', { command: 'ls' }, false, false],
    ['mcp__docs__read', { path: 'src' }, false, false],
    ['somebody', {}, false, false],
    ['codemode', { code: 'x' }, true, true],
    ['tool_search', { query: 'x' }, true, true],
  ];
  for (const [tool, input, ask, edits] of table) {
    const what = `${tool} ${JSON.stringify(input)}`;
    assert.equal(goes('ask', tool, input), ask, `ask: ${what}`);
    assert.equal(goes('edits', tool, input), edits, `edits: ${what}`);
    assert.equal(goes('free', tool, input), true, `free: ${what}`);
  }
});

test('a place is judged by where it really leads, and in doubt it is outside', () => {
  const outside = ['way-out/secret', 'way-out/new', 'dangling', '~/secret', '~someone/a', `@${beside}/a`, `file://${beside}/a`, 'https://a.b/c', 'file:%zz', '', 7, undefined];
  for (const place of outside) assert.equal(goes('edits', 'write', { path: place }), false, String(place));
  for (const place of ['@src/a.ts', `file://${folder}/src/a.ts`, 'src/../b.ts']) assert.equal(goes('edits', 'write', { path: place }), true, place);
});

test('the skills it was given are read unasked, and never written', () => {
  const skill = path.join(beside, 'lean');
  const may = (permission: Permission, tool: string, place: string) => mayGo(permission, tool, { path: place }, { ...where, skills: [skill] });
  assert.deepEqual([may('ask', 'read', path.join(skill, 'SKILL.md')), may('ask', 'ls', skill), may('ask', 'read', path.join(skill, '../secret'))], [true, true, false]);
  assert.equal(may('edits', 'write', path.join(skill, 'SKILL.md')), false);
});

test('.git, .pi and .agents are never written unasked, however they are spelled', () => {
  for (const place of ['.git/config', '.GIT/hooks/x', '.Pi/settings.json', '.agentſ/a', 'src/.git', '.g\u200Cit/x', 'git-link/config', '.agents/skills/a/SKILL.md']) {
    assert.equal(goes('edits', 'write', { path: place }), false, place);
  }
  assert.equal(goes('ask', 'read', { path: '.git/config' }), true);
});

test('a goal command goes alone, and nothing rides along', () => {
  for (const command of ['cindertrack goal ready', `cindertrack goal prove --text 'it''s; done' --value "17 < 20"`, 'cindertrack goal ask "Run it?"\n']) {
    assert.equal(goes('ask', 'bash', { command }), true, command);
  }
  for (const command of [
    'cindertrack goal ready; rm -rf .', 'cindertrack goal ready && x', 'cindertrack goal ready | x', 'cindertrack goal ready > x', 'cindertrack goal "$(x)"',
    'cindertrack goal "`x`"', 'cindertrack goal ready\nrm x', 'cindertrack goal $HOME', 'cindertrack goals', 'cindertrack serve', 'X=1 cindertrack goal ready', 'cindertrack goal ready &',
  ]) assert.equal(goes('ask', 'bash', { command }), false, command);
  assert.equal(mayGo('ask', 'bash', { command: 'cindertrack goal ready' }, { ...where, goalTools: false }), false);
});
