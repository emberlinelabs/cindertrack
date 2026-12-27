import assert from 'node:assert/strict';
import { chmodSync } from 'node:fs';
import { test } from 'node:test';
import { Refusal } from '../../refusal.ts';
import { openHome } from './home.ts';

test('plugins are asked for and switched by the command of their agent', async (t) => {
  const ran: string[][] = [];
  let isOn = true;
  const { write, get, post, home, shop } = openHome(t, {
    run: async (program, words, folder) => {
      ran.push([program.split('/').at(-1)!, ...words, folder]);
      if (program.endsWith('agy')) throw new Refusal(409, 'failed', 'agy says no');
      if (words[1] === 'list') return JSON.stringify([{ id: 'lean@shop', version: '1.0', scope: 'user', enabled: isOn, installPath: `${home}/p` }, { odd: 1 }]);
      isOn = words[1] === 'enable';
      return '';
    },
    environment: { PATH: '' },
  });
  for (const name of ['claude', 'agy']) chmodSync(write(`home/.local/bin/${name}`, '#!/bin/sh\n'), 0o755);
  write('home/p/skills/lean/SKILL.md', 'x');
  const { plugins, troubles } = await get('plugins?project=shop');
  assert.deepEqual(plugins, [{ id: 'lean@shop', name: 'lean', version: '1.0', on: true, scope: 'user', agent: 'claude', side: 'person', canSwitch: true, skills: ['lean'] }]);
  assert.deepEqual(troubles, [], 'agy is not in the PATH');
  const turn = (id: string, on: boolean) => post('turn', { project: 'shop', kind: 'plugin', agent: 'claude', side: 'person', id, scope: 'user', on });
  await turn('lean@shop', false);
  assert.deepEqual(ran.at(-1), ['claude', 'plugin', 'disable', '--scope', 'user', '--', 'lean@shop', shop]);
  const before = ran.length;
  assert.equal((await turn('--all', false)).refused, 'not-found');
  await turn('lean@shop', false);
  assert.equal(ran.filter((one) => one[2] !== 'list').length, 1, 'it is off already');
  assert.equal(ran.length, before + 2);
});

test('plugins that stand in the settings are switched there', async (t) => {
  const { write, read, get, post } = openHome(t, { environment: { PATH: '' } });
  const toml = '[plugins."docs@x"]\nenabled = true # yes\n\n[plugins."more@x".mcp_servers.a]\nenabled = false\n';
  write('home/.codex/config.toml', toml);
  const json = '{\n  "packages": [\n    "npm:one", // first\n    { "source": "two", "skills": ["a"] }\n  ]\n}\n';
  write('home/.pi/agent/settings.json', json);
  write('home/.config/opencode/opencode.json', '{"plugins": ["three", "-off.id", {"package": "four"}]}');
  // A Claude that is installed for the whole computer is found all the same, and tells of its own.
  const list = async () => (await get('plugins')).plugins.filter((one: any) => one.agent !== 'claude').map((one: any) => [one.agent, one.id, one.on, one.canSwitch]);
  assert.deepEqual(await list(), [
    ['codex', 'docs@x', true, true], ['codex', 'more@x', true, true], ['pi', 'npm:one', true, true], ['pi', 'two', true, false], ['opencode', 'three', null, false], ['opencode', 'four', null, false],
  ]);
  const turn = (agent: string, id: string, on: boolean) => post('turn', { kind: 'plugin', agent, side: 'person', id, scope: null, on });
  await turn('codex', 'docs@x', false);
  assert.equal(read('home/.codex/config.toml'), toml.replace('true # yes', 'false # yes'));
  await turn('pi', 'npm:one', false);
  assert.equal((await list())[2][2], false);
  await turn('pi', 'npm:one', true);
  assert.equal(read('home/.pi/agent/settings.json'), json);
  assert.equal((await turn('pi', 'two', false)).refused, 'cannot');
  assert.equal((await turn('opencode', 'three', false)).refused, 'cannot');
});

test('a plugin is brought in, up to date and away by the command of its agent, in a terminal and as one word', async (t) => {
  const seen: { projectId: string | null; command: string }[] = [];
  const { write, get, post, home } = openHome(t, {
    environment: { PATH: '' },
    run: async () => JSON.stringify([{ id: 'lean@shop', version: '1.0', scope: 'project', enabled: true }]),
    runSeen: async ({ projectId, command }) => (seen.push({ projectId, command }), { id: 's1' }) as never,
  });
  chmodSync(write('home/.local/bin/claude', '#!/bin/sh\n'), 0o755);
  write('home/.codex/config.toml', '[plugins."docs@x"]\nenabled = true\n');
  write('home/.pi/agent/settings.json', '{ "packages": ["npm:one"] }');
  const does = (agent: string, act: string, name: string, more = {}) => post('plugins/run', { agent, side: 'person', act, name, ...more });
  assert.deepEqual(await does('claude', 'add', ' lean@shop; rm -rf ~ '), { id: 's1' });
  await does('claude', 'source', 'owner/repo');
  await does('claude', 'update', 'lean@shop', { project: 'shop', scope: 'project' });
  await does('claude', 'remove', 'lean@shop', { project: 'shop', scope: 'project' });
  await does('codex', 'update', 'docs@x');
  await does('codex', 'remove', 'docs@x');
  await does('pi', 'remove', 'npm:one');
  await does('pi', 'add', 'npm:two', { project: 'shop', side: 'project' });
  await does('opencode', 'add', 'some-plugin');
  assert.deepEqual(seen.map(({ projectId, command }) => `${projectId ?? '-'} ${command}`), [
    "- claude plugin install -- 'lean@shop; rm -rf ~'", '- claude plugin marketplace add -- owner/repo',
    'shop claude plugin update --scope project -- lean@shop', 'shop claude plugin uninstall --scope project -- lean@shop',
    '- codex plugin marketplace upgrade x', '- codex plugin remove docs@x', '- pi remove npm:one', 'shop pi install npm:two -l', '- opencode plugin add some-plugin',
  ]);
  assert.equal((await does('codex', 'add', '--help')).refused, 'bad-name');
  assert.equal((await does('codex', 'remove', 'other@x')).refused, 'not-found');
  assert.equal((await does('pi', 'source', 'a/b')).refused, 'cannot');
  assert.deepEqual((await get('agents')).filter(({ pluginActs }: { pluginActs: unknown }) => pluginActs).map(({ id }: { id: string }) => id).toSorted(), ['claude', 'codex', 'opencode', 'pi']);
  assert.ok(home);
});

test('where there is no terminal nothing is offered that needs one', async (t) => {
  const { get, post } = openHome(t);
  assert.ok((await get('agents')).every(({ pluginActs }: { pluginActs: unknown }) => pluginActs === null));
  assert.equal((await post('plugins/run', { agent: 'pi', side: 'person', act: 'add', name: 'npm:one' })).refused, 'cannot');
});
