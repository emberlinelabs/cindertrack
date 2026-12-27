import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import { sampleOf, type HookLine } from '../../../protocol/hooks.ts';
import { openHome } from './home.ts';

const settings = `{
  // mine
  "model": "opus",
  "hooks": {
    "PreToolUse": [
      { "matcher": "Bash", "hooks": [{ "type": "command", "command": "guard --token=sk-abcdefghijklmnop12", "timeout": 5 }, { "type": "prompt", "prompt": "Is it safe?" }] }
    ],
    "Stop": [{ "hooks": [{ "type": "command", "command": "say done", "statusMessage": "Ringing" }] }]
  }
}
`;
const open = (t: TestContext, files: Record<string, string>, options: Parameters<typeof openHome>[1] = {}) => {
  const home = openHome(t, options);
  for (const [file, text] of Object.entries(files)) home.write(file, text);
  const list = async (query = ''): Promise<HookLine[]> => (await home.get(`hooks${query}`)).hooks;
  const one = async (part: string, query = '') => (await list(query)).find(({ line }) => line.includes(part))!;
  return { ...home, list, one };
};

test('the hooks of both agents are read the same way, secrets behind dots, and a file that is broken costs only its own', async (t) => {
  const { get, list } = open(t, {
    'home/.claude/settings.json': settings,
    'home/.codex/config.toml': '[features]\nhooks = false\n\n[[hooks.PostToolUse]]\nmatcher = "^Bash$"\n\n[[hooks.PostToolUse.hooks]]\ntype = "command"\ncommand = "look"\n',
    'home/.codex/hooks.json': '{ "hooks": { "Stop": [ ',
  });
  assert.deepEqual((await list()).map(({ agent, event, matcher, kind, line, timeout, more }) => [agent, event, matcher, kind, line, timeout, more]), [
    ['claude', 'PreToolUse', 'Bash', 'command', 'guard --token=••••••12', 5, []], ['claude', 'PreToolUse', 'Bash', 'prompt', 'Is it safe?', null, ['prompt']], ['claude', 'Stop', '', 'command', 'say done', null, ['statusMessage']],
    ['codex', 'PostToolUse', '^Bash$', 'command', 'look', null, []],
  ]);
  const { troubles, agents } = await get('hooks');
  assert.deepEqual(troubles.map(({ agent, line }: any) => [agent, line]), [['codex', 1]]);
  assert.deepEqual(agents.map((one: any) => [one.agent, one.allOff?.split('/').at(-1) ?? null, one.asksWith]), [['claude', null, null], ['codex', 'config.toml', '/hooks'], ['antigravity', null, null]]);
});

test('a hook is changed in its place, moves with its event, and the rest of the file stays as it was; an old version is refused', async (t) => {
  const { post, one, read, get } = open(t, { 'home/.claude/settings.json': settings });
  const guard = await one('guard');
  const wish = { project: null, agent: 'claude', side: 'person', spot: guard.spot, version: guard.version };
  assert.deepEqual(await post('hooks', { ...wish, hook: { event: 'PreToolUse', matcher: 'Bash', command: 'guard --all --token=••••••12', timeout: null } }), {});
  assert.equal(read('home/.claude/settings.json'), settings.replace('guard --token', 'guard --all --token').replace(', "timeout": 5', ''));
  assert.equal((await post('hooks', { ...wish, hook: null })).refused, 'changed');
  const now = await one('guard');
  await post('hooks', { ...wish, spot: now.spot, version: now.version, hook: { event: 'PostToolUse', matcher: 'Edit|Write', command: 'fmt', timeout: 9 } });
  const { hooks } = JSON.parse(read('home/.claude/settings.json').replace('// mine', ''));
  assert.deepEqual(hooks.PostToolUse, [{ matcher: 'Edit|Write', hooks: [{ type: 'command', command: 'fmt', timeout: 9 }] }]);
  assert.deepEqual(hooks.PreToolUse[0].hooks, [{ type: 'prompt', prompt: 'Is it safe?' }]);
  assert.ok((await get('copies')).length > 0, 'the file before is kept');
  const asked = await one('Is it safe');
  assert.equal((await post('hooks', { ...wish, spot: asked.spot, version: asked.version, hook: { event: 'Stop', matcher: '', command: 'x', timeout: null } })).refused, 'cannot');
});

test('a new hook goes beside those with the same pattern, and into a file that was not there', async (t) => {
  const { post, read, list } = open(t, { 'home/.claude/settings.json': settings });
  const add = (agent: string, event: string, matcher: string, command: string) => post('hooks', { project: null, agent, side: 'person', spot: null, version: null, hook: { event, matcher, command, timeout: null } });
  await add('claude', 'PreToolUse', 'Bash', 'second');
  await add('claude', 'PreToolUse', 'Edit', 'third');
  await add('codex', 'Interrupt', '', 'fourth');
  assert.deepEqual((await list()).map(({ event, line, spot }) => [event, line, spot!.group, spot!.index]).filter(([, line]) => ['second', 'third', 'fourth'].includes(line as string)), [['PreToolUse', 'second', 0, 2], ['PreToolUse', 'third', 1, 0], ['Interrupt', 'fourth', 0, 0]]);
  assert.deepEqual(JSON.parse(read('home/.codex/hooks.json')), { hooks: { Interrupt: [{ hooks: [{ type: 'command', command: 'fourth' }] }] } });
  assert.equal((await add('claude', 'Interrupt', '', 'x')).refused, 'cannot');
  assert.equal((await add('claude', 'Stop', '', ' ')).refused, 'not-understood');
});

test('switched off, a hook leaves the file whole and comes back whole; it stays with its file, and can go for good', async (t) => {
  const { post, one, read, list } = open(t, { 'home/.claude/settings.json': settings, 'shop/.claude/settings.json': '{ "hooks": { "Stop": [{ "hooks": [{ "type": "command", "command": "of shop" }] }] } }' });
  const done = await one('say done');
  await post('hooks/turn', { project: null, spot: done.spot, id: null, version: done.version, on: false });
  assert.equal(read('home/.claude/settings.json').includes('Stop'), false);
  const off = await one('say done');
  assert.deepEqual([off.spot, off.more, off.version], [null, ['statusMessage'], done.version]);
  await post('hooks/turn', { project: null, spot: null, id: off.id, version: off.version, on: true });
  assert.deepEqual(JSON.parse(read('home/.claude/settings.json').replace('// mine', '')).hooks.Stop, [{ hooks: [{ type: 'command', command: 'say done', statusMessage: 'Ringing' }] }]);

  const ofShop = await one('of shop', '?project=shop');
  assert.equal(ofShop.side, 'project');
  await post('hooks/turn', { project: 'shop', spot: ofShop.spot, id: null, version: ofShop.version, on: false });
  assert.equal((await list()).some(({ line }) => line === 'of shop'), false);
  const parked = await one('of shop', '?project=shop');
  await post('hooks/drop', { project: 'shop', id: parked.id });
  assert.equal(await one('of shop', '?project=shop'), undefined);
});

test('a hook in the TOML of an agent is changed and switched there too', async (t) => {
  const toml = 'model = "x"\n\n[[hooks.PostToolUse]]\nmatcher = "^Bash$"\n\n[[hooks.PostToolUse.hooks]]\ntype = "command"\ncommand = "look"\n\n[tui]\nbell = true\n';
  const { post, one, read } = open(t, { 'home/.codex/config.toml': toml });
  const look = await one('look');
  await post('hooks', { project: null, agent: 'codex', side: 'person', spot: look.spot, version: look.version, hook: { event: 'PostToolUse', matcher: '^Bash$', command: 'see', timeout: 3 } });
  assert.equal(read('home/.codex/config.toml'), toml.replace('"look"\n', '"see"\ntimeout = 3\n'));
  const see = await one('see');
  await post('hooks/turn', { project: null, spot: see.spot, id: null, version: see.version, on: false });
  assert.doesNotMatch(read('home/.codex/config.toml'), /hooks|see/);
  assert.match(read('home/.codex/config.toml'), /model = "x"[^]*\[tui\]\nbell = true/);
  const off = await one('see');
  await post('hooks/turn', { project: null, spot: null, id: off.id, version: off.version, on: true });
  assert.deepEqual([(await one('see')).matcher, (await one('see')).timeout], ['^Bash$', 3]);
});

test('a list of switched off hooks that cannot be read is not written over, and the hook stays on', async (t) => {
  const { post, one, read, write } = open(t, { 'home/.claude/settings.json': settings, 'data/agent-files/hooks-off.json': '[{ "id": "a", ' });
  const done = await one('say done');
  assert.equal((await post('hooks/turn', { project: null, spot: done.spot, id: null, version: done.version, on: false })).refused, 'broken-file');
  assert.deepEqual([read('data/agent-files/hooks-off.json'), read('home/.claude/settings.json')], ['[{ "id": "a", ', settings]);
  write('data/agent-files/hooks-off.json', '[]');
  assert.deepEqual(await post('hooks/turn', { project: null, spot: done.spot, id: null, version: done.version, on: false }), {});
});

test('a hook that came with a folder is not tried before the folder is agreed to, switched off neither', async (t) => {
  let isAgreed = true;
  const { post, one } = open(t, {
    'shop/.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo one' }] }] } }),
    'shop/.agents/hooks.json': JSON.stringify({ mine: { enabled: false, Stop: [{ type: 'command', command: 'echo two' }] } }),
  }, { letsLoad: () => isAgreed });
  const on = await one('echo one', '?project=shop');
  await post('hooks/turn', { project: 'shop', spot: on.spot, id: null, version: on.version, on: false });
  const off = [await one('echo one', '?project=shop'), await one('echo two', '?project=shop')];
  const tried = () => Promise.all(off.map(({ spot, id, version }) => post('hooks/try', { project: 'shop', spot, id, version, input: '{}' })));
  assert.deepEqual(off.map(({ spot }) => spot), [null, null]);
  assert.deepEqual((await tried()).map(({ out }) => out), ['one', 'two']);
  isAgreed = false;
  assert.deepEqual((await tried()).map(({ refused }) => refused), ['not-agreed', 'not-agreed']);
});

test('what a tried hook prints shows no secret, also none that CinderTrack was itself started with', async (t) => {
  const before = { ...process.env };
  t.after(() => { process.env = before; });
  Object.assign(process.env, { SHOP_TOKEN: 'plainword', XDG_SESSION_DESKTOP: 'ubuntu' });
  const { post, one } = open(t, { 'home/.claude/settings.json': JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo "$SHOP_TOKEN on $XDG_SESSION_DESKTOP"' }] }] } }) }, { environment: { SHOP_TOKEN: 'plainword', XDG_SESSION_DESKTOP: 'ubuntu' } });
  const { spot, version } = await one('SHOP');
  assert.equal((await post('hooks/try', { project: null, spot, id: null, version, input: '{}' })).out, '•••••• on ubuntu');
});

test('a hook is tried with a made-up event: what it says and what the agent makes of it', async (t) => {
  const command = (line: string, more = {}) => ({ type: 'command', command: line, ...more });
  const { post, list, shop } = open(t, {
    'shop/.claude/settings.json': JSON.stringify({ hooks: {
      PreToolUse: [{ matcher: 'Bash', hooks: [
        command('cat; echo; echo "$CLAUDE_PROJECT_DIR"'), command('echo no >&2; exit 2'), command(`echo '{"hookSpecificOutput":{"permissionDecision":"ask"}}'`), command(`echo '{"decision":"block"}'`), command('exit 3'), command('sleep 30', { timeout: 0.2 }),
        command('/bin/echo', { args: ['a b', '$HOME'] }),
      ] }],
      PostToolUse: [{ hooks: [command('exit 2')] }],
    } }),
  });
  const tried = [];
  for (const { spot, version, event, matcher } of await list('?project=shop')) tried.push(await post('hooks/try', { project: 'shop', spot, id: null, version, input: sampleOf(event, matcher) }));
  assert.deepEqual(tried.map(({ verdict, code }) => [verdict, code]), [['passes', 0], ['blocks', 2], ['asks', 0], ['blocks', 0], ['fails', 3], ['late', null], ['passes', 0], ['fails', 2]]);
  const [event, folder] = tried[0].out.split('\n');
  assert.deepEqual([JSON.parse(event).cwd, JSON.parse(event).tool_input.command, folder], [shop, 'echo hello', shop]);
  assert.deepEqual([tried[1].said, tried[6].out], ['no', 'a b $HOME']);
  const [first] = await list('?project=shop');
  assert.equal((await post('hooks/try', { project: 'shop', spot: first!.spot, id: null, version: 'x', input: '{}' })).refused, 'changed');
  assert.equal((await post('hooks/try', { project: 'shop', spot: first!.spot, id: null, version: first!.version, input: 'no' })).refused, 'not-understood');
});
