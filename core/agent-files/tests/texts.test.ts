import assert from 'node:assert/strict';
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, statSync, symlinkSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { copiesIn } from '../copies.ts';
import { openHome, skill } from './home.ts';

test('an instruction file is listed with who reads it now, and a missing one with its place', async (t) => {
  const { write, get, shop, home } = openHome(t);
  write('shop/AGENTS.md', 'Be kind.\n');
  write('home/.codex/AGENTS.override.md', 'For now.');
  write('home/.codex/AGENTS.md', 'Always.');
  write('home/.claude/rules/git.md', 'Small commits.');
  const lines: any[] = await get('instructions?project=shop');
  const at = (file: string) => lines.find((line) => line.path === file);
  const known = ['antigravity', 'claude', 'codex', 'cursor', 'dsh', 'grok', 'opencode', 'pi'];
  assert.deepEqual(at(`${shop}/AGENTS.md`).agents.filter((id: string) => known.includes(id)).sort(), known);
  assert.deepEqual(at(`${home}/.codex/AGENTS.override.md`).agents, ['codex']);
  assert.deepEqual(at(`${home}/.codex/AGENTS.md`).agents, []);
  assert.deepEqual(at(`${home}/.claude/rules/git.md`).agents, ['claude']);
  assert.deepEqual([at(`${home}/.claude/CLAUDE.md`).version, at(`${home}/.claude/CLAUDE.md`).agents], [null, ['claude']]);

  write('shop/CLAUDE.md', 'For Claude.');
  const after: any[] = await get('instructions?project=shop');
  assert.ok(!after.find((line) => line.path === `${shop}/AGENTS.md`).agents.includes('claude'), 'Claude reads its own file instead');
});

test('a text is written only over the version that was read', async (t) => {
  const { write, read, get, post, home } = openHome(t);
  const file = write('home/.claude/CLAUDE.md', 'One\n');
  const { version, text } = await get(`text?path=${encodeURIComponent(file)}`);
  assert.equal(text, 'One\n');
  write('home/.claude/CLAUDE.md', 'Somebody else\n');
  assert.equal((await post('text', { path: file, version, text: 'Two\n' })).refused, 'changed');
  assert.equal(read('home/.claude/CLAUDE.md'), 'Somebody else\n');
  assert.equal((await post('text', { path: file, version: null, text: 'Two\n' })).refused, 'exists');
  const fresh = await get(`text?path=${encodeURIComponent(file)}`);
  const written = await post('text', { path: file, version: fresh.version, text: 'Two\n' });
  assert.equal(read('home/.claude/CLAUDE.md'), 'Two\n');
  assert.equal((await get(`text?path=${encodeURIComponent(file)}`)).version, written.version);
  assert.deepEqual(readdirSync(`${home}/.claude`), ['CLAUDE.md'], 'nothing is left beside it');
  assert.equal((await post('text', { path: `${home}/.codex/AGENTS.md`, version: 'x', text: 'New' })).refused, 'changed');
  await post('text', { path: `${home}/.codex/AGENTS.md`, version: null, text: 'New' });
  assert.equal(statSync(`${home}/.codex/AGENTS.md`).mode & 0o777, 0o600);
});

test('line ends, a mark at the start, the rights and a link stay', async (t) => {
  const { write, read, get, post, home } = openHome(t);
  const real = write('home/.agents/AGENTS.md', '\ufeffOne\r\nTwo\r\n');
  chmodSync(real, 0o640);
  mkdirSync(`${home}/.claude`);
  const link = `${home}/.claude/CLAUDE.md`;
  symlinkSync('../.agents/AGENTS.md', link);
  const { text, version, link: leads } = await get(`text?path=${encodeURIComponent(link)}`);
  assert.deepEqual([text, leads], ['One\nTwo\n', real]);
  await post('text', { path: link, version, text: 'One\nThree\n' });
  assert.equal(read('home/.agents/AGENTS.md'), '\ufeffOne\r\nThree\r\n');
  assert.equal(readlinkSync(link), '../.agents/AGENTS.md');
  assert.equal(statSync(real).mode & 0o777, 0o640);

  const mixed = write('home/.codex/AGENTS.md', 'a\r\nb\n');
  const held = await get(`text?path=${encodeURIComponent(mixed)}`);
  await post('text', { path: mixed, version: held.version, text: `${held.text}c\n` });
  assert.equal(read('home/.codex/AGENTS.md'), 'a\r\nb\nc\n');
  const picture = write('home/.agents/skills/a/p.png', '');
  (await import('node:fs')).writeFileSync(picture, Buffer.from([0x89, 0x50, 0xff]));
  assert.equal((await get(`text?path=${encodeURIComponent(picture)}`)).refused, 'not-text');
});

test('before a file is first changed or deleted a copy is made, and there is a way back', async (t) => {
  const { write, read, get, post, home, data } = openHome(t);
  const file = write('home/.claude/CLAUDE.md', 'The first\n');
  let version = (await get(`text?path=${encodeURIComponent(file)}`)).version;
  for (const text of ['Second\n', 'Third\n']) version = (await post('text', { path: file, version, text })).version;
  let copies: any[] = await get('copies');
  assert.deepEqual(copies.map(({ path: of, why }) => [of, why]), [[file, 'changed']], 'our own second write needs none');
  assert.equal(readFileSync(path.join(data, 'agent-files/copies', copies[0].id, 'held'), 'utf8'), 'The first\n');
  assert.equal(statSync(path.join(data, 'agent-files/copies', copies[0].id)).mode & 0o777, 0o700);

  write('home/.claude/CLAUDE.md', 'By the agent\n');
  version = (await get(`text?path=${encodeURIComponent(file)}`)).version;
  await post('text', { path: file, version, text: 'Fourth\n' });
  assert.equal((await get('copies')).length, 2, 'what somebody else wrote is copied');

  version = (await get(`text?path=${encodeURIComponent(file)}`)).version;
  assert.equal((await post('remove', { path: file, version: 'old' })).refused, 'changed');
  const { copy } = await post('remove', { path: file, version });
  assert.ok(!existsSync(file));
  await post(`copies/${copy}/back`);
  assert.equal(read('home/.claude/CLAUDE.md'), 'Fourth\n');
  await post(`copies/${copies[0].id}/back`);
  assert.equal(read('home/.claude/CLAUDE.md'), 'The first\n');
  copies = await get('copies');
  assert.equal(copies.length, 4, 'what was there when it was put back is copied too');
  assert.equal((await post('copies/nothing/back')).refused, 'not-found');

  const later = copiesIn(data, () => Date.now() + 31 * 24 * 3600 * 1000);
  assert.deepEqual(later.list(), []);
  assert.deepEqual(readdirSync(path.join(data, 'agent-files/copies')), []);
  assert.ok(existsSync(home));
});

test('only the files of the agents are opened, wherever a path or a link leads', async (t) => {
  const { write, get, post, home, shop, top } = openHome(t);
  write('home/.ssh/id_rsa', 'KEY');
  write('elsewhere/SKILL.md', skill('else'));
  write('home/.claude/skills/bad/SKILL.md', skill('bad'));
  symlinkSync(`${home}/.ssh/id_rsa`, `${home}/.claude/skills/bad/notes.md`);
  symlinkSync(`${top}/elsewhere`, `${home}/.claude/skills/away`);
  write('shop/.claude/skills/x/SKILL.md', skill('x'));
  symlinkSync(`${home}/.claude/skills/bad`, `${shop}/.claude/skills/out`);
  symlinkSync(`${home}/.ssh/id_rsa`, `${shop}/CLAUDE.md`);
  write('shop/.git/config', '[core]');
  symlinkSync('.git/config', `${shop}/AGENTS.md`);
  symlinkSync(`${home}/nowhere`, `${shop}/CLAUDE.local.md`);
  const outside = [
    `${home}/.ssh/id_rsa`, `${home}/.claude/settings.json`, `${home}/.claude.json`, `${home}/.claude/skills/../../.ssh/id_rsa`, `${home}/.claude/skills`, '.claude/CLAUDE.md', '',
    `${home}/.claude/skills/bad/notes.md`, `${home}/.claude/skills/away/SKILL.md`, `${home}/.claude/skills/.hidden/SKILL.md`, `${home}/.claude/CLAUDE.md\0`, `${home}/.claude/agents/a.txt`,
    `${home}/.claude/agents/a/b.md`, `${shop}/CLAUDE.md`, `${shop}/AGENTS.md`, `${shop}/CLAUDE.local.md`, `${shop}/.claude/skills/out/SKILL.md`, `${shop}/package.json`,
  ];
  for (const file of outside) {
    assert.equal((await get(`text?project=shop&path=${encodeURIComponent(file)}`)).refused, 'outside', file);
    assert.equal((await post('text', { project: 'shop', path: file, version: null, text: 'x' })).refused, 'outside', file);
  }
  assert.equal((await get(`text?path=${encodeURIComponent(`${shop}/.claude/skills/x/SKILL.md`)}`)).refused, 'outside', 'without its project');
  assert.equal((await get('skills?project=nobody')).refused, 'not-found');
  assert.equal((await post('text', { path: `${home}/.claude/skills/file.md`, version: null, text: 'x' })).refused, 'outside');

  // A link itself can always be taken away, and what it leads to stays.
  await post('remove', { path: `${home}/.claude/skills/away`, version: null });
  assert.ok(existsSync(`${top}/elsewhere/SKILL.md`) && !existsSync(`${home}/.claude/skills/away`));
  const [copy] = await get('copies');
  await post(`copies/${copy.id}/back`);
  assert.ok(lstatSync(`${home}/.claude/skills/away`).isSymbolicLink());
});

test('a home that is kept elsewhere by links works', async (t) => {
  const { write, read, get, post, home, top } = openHome(t);
  write('dotfiles/claude/CLAUDE.md', 'Dots\n');
  write('dotfiles/claude/skills/a/SKILL.md', skill('a'));
  symlinkSync(`${top}/dotfiles/claude`, `${home}/.claude`);
  const file = `${home}/.claude/CLAUDE.md`;
  const { version } = await get(`text?path=${encodeURIComponent(file)}`);
  await post('text', { path: file, version, text: 'New\n' });
  assert.equal(read('dotfiles/claude/CLAUDE.md'), 'New\n');
  assert.equal((await get('skills'))[0].version.length, 32);
  assert.equal((await get('copies')).length, 1);
});

test('instructions go to another agent, unless it reads them already or has its own', async (t) => {
  const { write, read, post, home, shop } = openHome(t);
  write('home/.claude/CLAUDE.md', 'Mine\n');
  const path = `${home}/.claude/CLAUDE.md`;
  assert.deepEqual((await post('copy', { kind: 'instructions', path, to: { agent: 'codex', side: 'person' } })).path, `${home}/.codex/AGENTS.md`);
  assert.equal(read('home/.codex/AGENTS.md'), 'Mine\n');
  assert.equal((await post('copy', { kind: 'instructions', path, to: { agent: 'codex', side: 'person' } })).refused, 'exists');
  assert.equal((await post('copy', { kind: 'instructions', path, to: { agent: 'opencode', side: 'person' } })).refused, 'sees-it');
  assert.equal((await post('copy', { kind: 'instructions', path, to: { agent: 'cursor', side: 'person' } })).refused, 'cannot');
  assert.equal((await post('copy', { kind: 'instructions', path, to: { agent: 'pi', side: 'project' } })).refused, 'not-found');
  await post('copy', { project: 'shop', kind: 'instructions', path, to: { agent: 'pi', side: 'project' } });
  assert.equal(statSync(`${shop}/AGENTS.md`).mode & 0o777, 0o644);
});

test('under all projects stand the copies of every project too, and each goes back to its own', async (t) => {
  const { write, read, get, post } = openHome(t);
  const mine = write('home/.claude/CLAUDE.md', 'Mine');
  const file = write('shop/AGENTS.md', 'Of the shop');
  for (const [path, project] of [[mine, null], [file, 'shop']] as const) await post('remove', { project, path, version: (await get(`text?path=${encodeURIComponent(path)}${project ? `&project=${project}` : ''}`)).version });
  write('elsewhere/AGENTS.md', 'x');
  const all: any[] = await get('copies');
  assert.deepEqual(all.map(({ path, project }) => [path, project]).sort(), [[mine, null], [file, 'shop']].sort());
  const { id } = all.find(({ path }) => path === file);
  assert.equal((await get(`copies/${id}`)).refused, 'not-found', 'it is asked for with its project');
  assert.deepEqual(await get(`copies/${id}?project=shop`), { kind: 'text', was: 'Of the shop', now: null });
  await post(`copies/${id}/back`, { project: 'shop' });
  assert.equal(read('shop/AGENTS.md'), 'Of the shop');
});
