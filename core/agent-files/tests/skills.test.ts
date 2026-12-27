import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readlinkSync, symlinkSync } from 'node:fs';
import { test } from 'node:test';
import { readSettings } from '../settings-text.ts';
import { openHome, skill } from './home.ts';

test('a skill stands once, with every place and every agent that sees it', async (t) => {
  const { write, get, home, shop, top } = openHome(t);
  write('home/.agents/skills/lean/SKILL.md', skill('lean', '"Say: less"'));
  write('home/.agents/skills/lean/scripts/run.sh', 'x');
  mkdirSync(`${home}/.claude/skills`, { recursive: true });
  symlinkSync('../../.agents/skills/lean', `${home}/.claude/skills/lean`);
  write('elsewhere/SKILL.md', skill('else'));
  symlinkSync(`${top}/elsewhere`, `${home}/.claude/skills/away`);
  write('home/.claude/skills/no-skill/README.md', 'x');
  write('shop/.claude/skills/ship/SKILL.md', skill('ship'));
  const list: any[] = await get('skills?project=shop');
  assert.deepEqual(list.map((one) => one.name), ['away', 'lean', 'ship']);
  const [away, lean, ship] = list;
  assert.deepEqual([away.version, away.about, away.at[0].link], [null, '', `${top}/elsewhere`]);
  assert.deepEqual([lean.about, lean.files, lean.tokens], ['Say: less', ['scripts/run.sh'], { listed: 4, whole: 13 }]);
  assert.deepEqual(lean.at.map((one: any) => one.path), [`${home}/.agents/skills/lean`, `${home}/.claude/skills/lean`]);
  const known = ['claude', 'codex', 'pi', 'opencode', 'antigravity', 'dsh', 'cursor', 'grok'];
  assert.deepEqual(lean.agents.map((one: any) => one.id).filter((id: string) => known.includes(id)), known);
  assert.deepEqual(ship.agents.filter((one: any) => known.includes(one.id)).map((one: any) => `${one.id} ${one.side}`), ['claude project', 'opencode project', 'cursor project', 'grok project']);
  assert.equal(ship.at[0].path, `${shop}/.claude/skills/ship`);
});

test('a skill is switched for one agent, in the way of that agent, and back to the same file', async (t) => {
  const { write, read, get, post, home } = openHome(t);
  const path = `${home}/.agents/skills/lean`;
  write('home/.agents/skills/lean/SKILL.md', skill('lean'));
  mkdirSync(`${home}/.claude/skills`, { recursive: true });
  symlinkSync(path, `${home}/.claude/skills/lean`);
  const files: Record<string, [string, string, (settings: any) => unknown, unknown]> = {
    claude: ['home/.claude/settings.json', '{\n  // mine\n  "model": "x",\n  "skillOverrides": { "other": "off" }\n}\n', (all) => all.skillOverrides, { other: 'off', lean: 'off' }],
    codex: ['home/.codex/config.toml', '# mine\nmodel = "x"\n\n[tui]\na = 1\n', (all) => all.skills.config, [{ path: `${path}/SKILL.md`, enabled: false }]],
    pi: ['home/.pi/agent/settings.json', '{ "skills": ["~/more"] }', (all) => all.skills, ['~/more', `-${path}`]],
    opencode: ['home/.config/opencode/opencode.jsonc', '{\n  "permissions": [\n    { "action": "*", "resource": "*", "effect": "allow" }, // all\n  ],\n}\n', (all) => all.permissions.at(-1), { action: 'skill', resource: 'lean', effect: 'deny' }],
    grok: ['home/.grok/config.toml', '[skills]\npaths = []\n', (all) => all.skills, { paths: [], disabled: ['lean'] }],
  };
  for (const [agent, [file, before, part, wanted]] of Object.entries(files)) {
    write(file, before);
    const isOn = async () => (await get('skills'))[0].agents.find((one: any) => one.id === agent).on;
    assert.equal(await isOn(), true, agent);
    await post('turn', { kind: 'skill', path, agent, side: 'person', on: false });
    assert.deepEqual(part(readSettings(file.endsWith('toml') ? 'toml' : 'json', read(file))), wanted, agent);
    assert.equal(await isOn(), false, agent);
    await post('turn', { kind: 'skill', path, agent, side: 'person', on: true });
    assert.equal(await isOn(), true, agent);
    if (['claude', 'pi', 'opencode'].includes(agent)) assert.equal(read(file), before, agent);
  }
  assert.ok(!existsSync(`${home}/.config/opencode/opencode.json`), 'no second file beside the one that is there');
  assert.equal((await post('turn', { kind: 'skill', path, agent: 'dsh', side: 'person', on: false })).refused, 'cannot');
});

test('what another rule keeps off is overruled, or it is said that it cannot be', async (t) => {
  const { write, get, post, home, shop } = openHome(t);
  write('home/.config/opencode/skills/lean/SKILL.md', skill('lean'));
  write('home/.config/opencode/opencode.json', '{"permissions": [{"action": "skill", "resource": "le*", "effect": "deny"}]}');
  const turn = (agent: string, path: string, side: string, on: boolean) => post('turn', { project: 'shop', kind: 'skill', path, agent, side, on });
  const lean = `${home}/.config/opencode/skills/lean`;
  assert.equal((await get('skills'))[0].agents[0].on, false);
  await turn('opencode', lean, 'person', true);
  assert.equal((await get('skills'))[0].agents[0].on, true);

  write('home/.claude/skills/ship/SKILL.md', skill('ship'));
  write('shop/.claude/settings.local.json', '{"skillOverrides": {"ship": "off"}}');
  const held = await turn('claude', `${home}/.claude/skills/ship`, 'person', true);
  assert.equal(held.refused, 'cannot');
  assert.ok(!existsSync(`${home}/.claude/settings.json`), 'nothing was written');

  write('shop/.claude/skills/deploy/SKILL.md', skill('deploy'));
  write('shop/.claude/settings.json', '{"skillOverrides": {"deploy": "off"}}');
  await turn('claude', `${shop}/.claude/skills/deploy`, 'project', true);
  const deploy = (await get('skills?project=shop')).find((one: any) => one.name === 'deploy');
  assert.equal(deploy.agents.find((one: any) => one.id === 'claude').on, true);
});

test('a skill is made, copied with its files, and deleted with a way back', async (t) => {
  const { read, write, get, post, home, shop } = openHome(t);
  const about = 'Ships: "now" # really';
  const { path, version } = await post('make', { kind: 'skill', to: { agent: 'claude', side: 'person' }, name: 'ship-it', about, words: '# Ship\n' });
  assert.equal(path, `${home}/.claude/skills/ship-it`);
  assert.equal(read('home/.claude/skills/ship-it/SKILL.md'), `---\nname: ship-it\ndescription: ${JSON.stringify(about)}\n---\n\n# Ship\n`);
  assert.equal((await post('make', { kind: 'skill', to: { agent: 'claude', side: 'person' }, name: 'ship-it', about, words: '' })).refused, 'exists');
  for (const name of ['../x', 'A', '', '.x', 'a/b']) assert.equal((await post('make', { kind: 'skill', to: { agent: 'pi', side: 'person' }, name, about, words: '' })).refused, 'bad-name', name);

  write('home/.claude/skills/ship-it/scripts/go.sh', 'go');
  write('home/secret', 's');
  symlinkSync('go.sh', `${path}/scripts/same.sh`);
  symlinkSync('../../../secret', `${path}/out`);
  const copied = await post('copy', { project: 'shop', kind: 'skill', path, to: { agent: 'codex', side: 'project' } });
  assert.deepEqual(copied, { path: `${shop}/.agents/skills/ship-it`, left: ['out'] });
  assert.equal(readFileSync(`${copied.path}/scripts/go.sh`, 'utf8'), 'go');
  assert.equal(readlinkSync(`${copied.path}/scripts/same.sh`), 'go.sh');
  assert.equal((await post('copy', { kind: 'skill', path, to: { agent: 'opencode', side: 'person' } })).refused, 'sees-it');
  assert.equal((await post('copy', { project: 'shop', kind: 'skill', path, to: { agent: 'codex', side: 'project' } })).refused, 'exists');

  assert.equal((await post('remove', { path, version: 'x' })).refused, 'changed');
  const { copy } = await post('remove', { path, version });
  assert.ok(!existsSync(path));
  assert.equal((await get('skills')).length, 0);
  await post(`copies/${copy}/back`);
  assert.equal(readFileSync(`${path}/scripts/go.sh`, 'utf8'), 'go');
});

test('helpers of every agent are listed, switched, and copied in the form of the other one', async (t) => {
  const { write, read, get, post, home, shop } = openHome(t);
  const text = '---\nname: Code Reader\ndescription: Reads "it" again\nmodel: opus # the big one\ntools: Read, Grep\n---\n\nLook at C:\\dir and """quotes""".\nSay why.\n';
  const path = write('home/.claude/agents/reader.md', text);
  const [line] = await get('helpers');
  assert.deepEqual([line.name, line.about, line.on, line.canSwitch, line.agent], ['Code Reader', 'Reads "it" again', true, true, 'claude']);

  await post('turn', { kind: 'helper', path, on: false });
  assert.deepEqual(JSON.parse(read('home/.claude/settings.json')), { permissions: { deny: ['Agent(Code Reader)'] } });
  assert.equal((await get('helpers'))[0].on, false);
  await post('turn', { kind: 'helper', path, on: true });
  assert.equal((await get('helpers'))[0].on, true);

  const codex = await post('copy', { kind: 'helper', path, to: { agent: 'codex', side: 'person' } });
  assert.deepEqual([codex.path, codex.left], [`${home}/.codex/agents/code-reader.toml`, ['model', 'tools']]);
  assert.deepEqual(readSettings('toml', read('home/.codex/agents/code-reader.toml')), {
    name: 'code-reader', description: 'Reads "it" again', developer_instructions: 'Look at C:\\dir and """quotes""".\nSay why.\n',
  });
  assert.equal((await post('turn', { kind: 'helper', path: codex.path, on: false })).refused, 'cannot');

  const open = await post('copy', { project: 'shop', kind: 'helper', path: codex.path, to: { agent: 'opencode', side: 'project' } });
  const before = read('shop/.opencode/agents/code-reader.md');
  assert.equal(before, '---\nname: code-reader\ndescription: "Reads \\"it\\" again"\nmode: subagent\n---\n\nLook at C:\\dir and """quotes""".\nSay why.\n');
  await post('turn', { project: 'shop', kind: 'helper', path: open.path, on: false });
  assert.equal(read('shop/.opencode/agents/code-reader.md'), before.replace('subagent\n---', 'subagent\ndisabled: true\n---'));
  assert.equal((await get('helpers?project=shop')).find((one: any) => one.agent === 'opencode').on, false);
  await post('turn', { project: 'shop', kind: 'helper', path: open.path, on: true });
  assert.equal(read('shop/.opencode/agents/code-reader.md'), before);

  const same = await post('copy', { project: 'shop', kind: 'helper', path, to: { agent: 'claude', side: 'project' } });
  assert.deepEqual([same.path, same.left, read('shop/.claude/agents/reader.md')], [`${shop}/.claude/agents/reader.md`, [], text]);
  assert.equal((await post('make', { kind: 'helper', to: { agent: 'dsh', side: 'person' }, name: 'a', about: 'b', words: '' })).refused, 'cannot');
});
