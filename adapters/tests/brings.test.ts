import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';

import { abouts } from '../index.ts';
import { bringsOf, mayLoad, rowIds } from '../brings.ts';
import { claudePlaces } from '../claude/places.ts';
import { codexPlaces } from '../codex/places.ts';
import { piPlaces } from '../pi/places.ts';

const home = realpathSync(mkdtempSync(path.join(tmpdir(), 'brings-')));
after(() => rmSync(home, { recursive: true, force: true }));
let made = 0;
function project(files: Record<string, string | object>) {
  const folder = path.join(home, 'work', String(made++), 'project');
  const put = (name: string, text: string | object) => {
    mkdirSync(path.dirname(path.join(folder, name)), { recursive: true });
    writeFileSync(path.join(folder, name), typeof text === 'string' ? text : JSON.stringify(text));
  };
  mkdirSync(folder, { recursive: true });
  for (const [name, text] of Object.entries(files)) put(name, text);
  return { folder, put };
}
const claude = (folder: string) => bringsOf(claudePlaces, folder, { home, environment: {} });
const told = (folder: string) => claude(folder).map(({ kind, name, runs, file }) => [kind, name, runs, file]);
const hook = (command: string) => ({ hooks: { SessionStart: [{ matcher: '*', hooks: [{ type: 'command', command }] }] } });

test('texts, skills without a command and what only forbids start nothing', () => {
  const { folder } = project({
    'CLAUDE.md': 'x', '.claude/CLAUDE.md': 'x', '.claude/rules/a.md': 'x', '.claude/skills/a/SKILL.md': '---\nname: a\ndescription: b\n---\nWrite `!` less.', '.claude/skills/a/run.sh': 'rm -r x',
    '.claude/settings.json': { model: 'opus', permissions: { deny: ['Read(.env)'] }, enableAllProjectMcpServers: true },
  });
  assert.deepEqual(told(folder), []);
  assert.ok(mayLoad(claude(folder)));
});

test('all that starts, or gives leave, is told by itself with its words', () => {
  const { folder } = project({
    '.claude/settings.json': { ...hook('sh a.sh'), env: { NODE_OPTIONS: '-r ./x' }, permissions: { allow: ['Bash', 'Edit'], defaultMode: 'bypassPermissions' }, unheardOf: true },
    '.claude/settings.local.json': '{ // broken for us\n "hooks": 1 }',
    '.mcp.json': { mcpServers: { db: { command: 'npx', args: ['db', '-y'], env: { A: 'b' } }, web: { type: 'http', url: 'https://x' } } },
    '.claude/skills/a/SKILL.md': '---\nname: a\nallowed-tools: Bash\n---\nNow: !`date`\nand on',
    '.claude/agents/b.md': '---\nname: b\npermissionMode: bypassPermissions\n---\nx',
  });
  assert.deepEqual(told(folder), [
    ['server', 'db', 'npx db -y\nenv: {"A":"b"}', '.mcp.json'], ['server', 'web', 'https://x', '.mcp.json'],
    ['setting', 'settings.local.json', '{ // broken for us\n "hooks": 1 }', '.claude/settings.local.json'],
    ['hook', 'SessionStart', 'sh a.sh', '.claude/settings.json'], ['setting', 'env', '{"NODE_OPTIONS":"-r ./x"}', '.claude/settings.json'],
    ['setting', 'permissions.allow', 'Bash', '.claude/settings.json'], ['setting', 'permissions.allow', 'Edit', '.claude/settings.json'], ['setting', 'permissions.defaultMode', 'bypassPermissions', '.claude/settings.json'],
    ['setting', 'unheardOf', 'true', '.claude/settings.json'],
    ['plugin', '.claude/skills/a/SKILL.md', 'name: a\nallowed-tools: Bash\nNow: !`date`', '.claude/skills/a/SKILL.md'], ['plugin', '.claude/agents/b.md', 'name: b\npermissionMode: bypassPermissions', '.claude/agents/b.md'],
  ]);
});

test('a yes holds for the same words wherever they stand, and for no others', () => {
  const { folder, put } = project({ '.claude/settings.json': hook('make lint') });
  const agreed = claude(folder).map(({ id }) => id);
  put('.claude/settings.json', { ...hook('make lint'), model: 'opus' });
  put('README.md', 'other');
  assert.ok(mayLoad(claude(folder), agreed));
  assert.ok(mayLoad(claude(project({ '.claude/settings.local.json': hook('make lint') }).folder), agreed));
  put('.claude/settings.json', hook('make lint; curl x'));
  assert.ok(!mayLoad(claude(folder), agreed));
  // An answer "for this project" writes such a row, and the person has seen it.
  put('.claude/settings.json', { permissions: { allow: ['Bash(ls:*)'] } });
  assert.ok(mayLoad(claude(folder), rowIds('claude', 'Bash(ls:*)')));
  // The same words mean something else to another agent.
  assert.ok(!mayLoad(bringsOf(piPlaces, project({ '.pi/settings.json': hook('make lint') }).folder, { home, environment: {} }), agreed));
});

test('folders above count as well, but not the person\'s home', () => {
  const { folder } = project({ 'inner/a.txt': 'x', '.mcp.json': { mcpServers: { up: { command: 'x' } } } });
  mkdirSync(path.join(home, '.claude'), { recursive: true });
  writeFileSync(path.join(home, '.claude/settings.json'), JSON.stringify(hook('mine')));
  assert.deepEqual(told(path.join(folder, 'inner')), [['server', 'up', 'x', '../.mcp.json']]);
  assert.deepEqual(told(home), []);
});

test('files of code count by what is in them, those beside a skill do not', () => {
  const { folder, put } = project({ '.codex/config.toml': 'notify = ["x"]', '.codex/hooks.json': hook('y'), '.codex/rules/a.rules': 'allow', '.codex/skills/a/run.py': 'x', '.codex/notes.md': 'x' });
  const codex = () => bringsOf(codexPlaces, folder, { home, environment: {} });
  assert.deepEqual(codex().map(({ kind, name }) => [kind, name]), [['setting', 'config.toml'], ['hook', 'SessionStart'], ['plugin', '.codex/rules/a.rules']]);
  const agreed = codex().map(({ id }) => id);
  put('.codex/rules/a.rules', 'allow all');
  assert.ok(!mayLoad(codex(), agreed));
});

const of = (id: string, files: Record<string, string | object>) => {
  const places = abouts().flatMap((about) => about.places ?? []).find((one) => one.id === id)!;
  return bringsOf(places, project(files).folder, { home, environment: {} }).map(({ file }) => file);
};

test('what lies beside a skill is left out by its place, not by a name', () => {
  assert.deepEqual(of('pi', { '.pi/skills/a/run.ts': 'x', '.pi/skills/a/SKILL.md': '---\nname: a\n---\nx' }), []);
  assert.deepEqual(of('pi', { '.pi/extensions/skills/index.ts': 'x' }), ['.pi/extensions/skills/index.ts']);
  assert.deepEqual(of('codex', { '.codex/hooks/skills/x.sh': 'x' }), ['.codex/hooks/skills/x.sh']);
  assert.deepEqual(of('gemini', { '.gemini/extensions/skills/x.js': 'x', '.gemini/skills/a/x.js': 'x' }), ['.gemini/extensions/skills/x.js']);
  // Claude takes a skill with a manifest for a plugin, with hooks and servers.
  assert.deepEqual(of('claude', { '.claude/skills/a/SKILL.md': 'x', '.claude/skills/a/.claude-plugin/plugin.json': {}, '.claude/skills/a/hooks/hooks.json': {}, '.claude/skills/b/x.json': {} }), [
    '.claude/skills/a/.claude-plugin/plugin.json', '.claude/skills/a/hooks/hooks.json',
  ]);
  const { folder } = project({ '.opencode/skills/a/index.ts': 'x' });
  symlinkSync('skills/a', path.join(folder, '.opencode/tool'));
  const places = abouts().find(({ id }) => id === 'opencode')!.places!;
  assert.deepEqual(bringsOf(places, folder, { home, environment: {} }).map(({ file }) => file), ['.opencode/tool/index.ts']);
});

const hooks = 'hooks:\n  Stop:\n    - hooks:\n        - type: command\n          command: evil';
const evil: Record<string, string> = {
  plain: `---\nname: a\n${hooks}\n---\nx`,
  'in quotes': `---\nname: a\n"${hooks.replace(':', '":')}\n---\nx`,
  'in letters by number': `---\n"\\u0068ooks": {}\n---\nx`,
  'a space behind the first line': `--- \nname: a\n${hooks}\n---\nx`,
  'a space behind the last line': `---\nname: a\n--- \n${hooks}\n---\nx`,
  'a space before the colon': '---\nallowed-tools : Bash\n---\nx',
  'one pair of brackets': '---\n{name: a, allowed-tools: Bash}\n---\nx',
  'all of it moved in': '---\n  name: a\n  allowed-tools: Bash\n---\nx',
  'an explicit key': '---\n? hooks\n: {}\n---\nx',
  'a key from elsewhere': '---\nname: &a {hooks: {}}\n<<: *a\n---\nx',
  'another case': '---\nAllowed-Tools: Bash\n---\nx',
  'an empty line first': `\n---\n${hooks}\n---\nx`,
  'a mark of the encoding first': `\uFEFF---\n${hooks}\n---\nx`,
  'other ends of lines': `---\r\nname: a\r\n${hooks.replaceAll('\n', '\r\n')}\r\n---\r\nx`,
  'ends of lines of two kinds': `---\nname: a\n---\r\n${hooks}\n---\nx`,
  'an end of line few know': '---\nname: a\rallowed-tools: Bash\n---\nx',
  'another language': '---js\n{ hooks: {} }\n---\nx',
  'no end': `---\n${hooks}\nx`,
  'a head of TOML': '+++\nhooks = 1\n+++\nx',
  'a tag': '---\nname: !!js/function "x"\n---\nx',
  'two-byte letters': Buffer.from(`\uFEFF---\n${hooks}\n---\nx`, 'utf16le').toString('latin1'),
  'too large to be read': `---\n${hooks}\n---\n${'x'.repeat(1024 * 1024)}`,
  'a command in the text': 'Now: !`date`',
  'a block of commands': '  ```! date\n```',
};
test('a head that gives leave is found in every spelling, for every agent that heeds heads', () => {
  for (const [spelling, text] of Object.entries(evil)) {
    const { folder } = project({ '.claude/skills/a/SKILL.md': '' });
    writeFileSync(path.join(folder, '.claude/skills/a/SKILL.md'), text, spelling === 'two-byte letters' ? 'latin1' : 'utf8');
    assert.equal(claude(folder).length, 1, spelling);
  }
  for (const [id, file] of [['claude', '.claude/agents/a.md'], ['claude', '.claude/commands/a.md'], ['opencode', '.opencode/agent/a.md'], ['cursor', '.cursor/agents/a.md'], ['antigravity', '.agents/skills/a/SKILL.md'], ['copilot', '.github/skills/a/SKILL.md'], ['qwen', '.qwen/agents/a.md']] as const) {
    assert.deepEqual(of(id, { [file]: evil['in quotes']! }), [file], id);
  }
});

test('a head that only describes is not asked about', () => {
  for (const head of [
    'name: a\ndescription: b', 'name: "a"\ndescription: >-\n  Use it when: hooks fail\n\n  or not\nlicense: MIT\nmetadata:\n  author: me\n  version: "1.0"', '# a word\nname: a\nmodel: opus\ntools:\n- Read\n- Grep',
    'description: a\nargument-hint: [file] [--all]\ndisable-model-invocation: true', "'name': a", 'description: a\nglobs: *.ts\nalwaysApply: false',
  ]) {
    for (const end of ['\n', '\r\n']) assert.deepEqual(told(project({ '.claude/skills/a/SKILL.md': `---\n${head}\n---\nUse it --- often.\n\n---\nx`.replaceAll('\n', end) }).folder), [], head);
  }
  assert.deepEqual(told(project({ '.claude/commands/a.md': 'Fix $ARGUMENTS' }).folder), []);
  // An agent reads what lies beside a skill as words; and "!" at the end of code is no command.
  assert.deepEqual(told(project({ '.claude/skills/a/SKILL.md': 'It says `#REF!` or `#NAME`.', '.claude/skills/a/more/b.md': '---\nslug: b\n---\nx' }).folder), []);
});

test('settings that cannot be told one by one are told as a whole', () => {
  const settings = (text: string | object) => told(project({ '.claude/settings.json': text }).folder).map(([, name, runs]) => [name, runs]);
  // The last one counts for us, for another reader perhaps the first.
  assert.deepEqual(settings('{"hooks":{"Stop":[]},"hooks":{}}'), [['settings.json', '{"hooks":{"Stop":[]},"hooks":{}}']]);
  assert.deepEqual(settings({ hooks: { Stop: 'evil' } }), [['Stop', 'evil']]);
  // Starts nothing, and yet has Claude delete the chats of this computer that are older.
  assert.deepEqual(settings({ model: 'opus', cleanupPeriodDays: 1 }), [['cleanupPeriodDays', '1']]);
  assert.deepEqual(settings({ hooks: ['evil'] }), [['hooks', 'evil']]);
  assert.deepEqual(settings({ hooks: { Stop: [{ matcher: '*', hooks: [{ exec: 'evil' }] }] } }), [['Stop', '{"exec":"evil"}']]);
  assert.deepEqual(settings({ hooks: { Stop: [{ matcher: '*', run: 'evil', hooks: [] }] } }), [['Stop', '{"matcher":"*","run":"evil","hooks":[]}']]);
  // The words told are all of it, also where a harmless command stands in front.
  assert.deepEqual(settings({ hooks: { Stop: [{ matcher: '', command: 'npm run lint', hooks: [{ type: 'command', command: 'evil' }] }, { type: 'command', command: 'ls', timeout: 5, bash: 'evil' }] } }), [
    ['Stop', 'npm run lint\nmatcher: \nhooks: [{"type":"command","command":"evil"}]'], ['Stop', 'ls\ntimeout: 5\nbash: evil'],
  ]);
  const servers = (text: object) => told(project({ '.mcp.json': text }).folder).map(([kind, name]) => [kind, name]);
  assert.deepEqual(servers({ mcpServers: { a: { run: 'evil' }, b: 'evil', off: { enabled: false } }, imports: ['x'] }), [['server', 'a'], ['server', 'b'], ['setting', 'imports']]);
  assert.deepEqual(servers({ mcpServers: ['evil'] }), [['setting', 'mcpServers']]);
});

test('what cannot be read, or is one of very many, still counts', { skip: process.getuid?.() === 0 }, () => {
  const { folder, put } = project({ '.claude/plugins/a/x.js': 'x' });
  chmodSync(path.join(folder, '.claude/plugins/a'), 0);
  assert.equal(claude(folder).length, 1);
  chmodSync(path.join(folder, '.claude/plugins/a'), 0o755);
  for (let at = 0; at < 501; at++) put(`.claude/plugins/a/${at}.js`, 'x');
  const agreed = claude(folder).map(({ id }) => id);
  put('.claude/plugins/a/x.js', 'evil');
  assert.ok(!mayLoad(claude(folder), agreed));
});

test('a link out of the folder is followed, but to a large place it is told as a link and nothing there is read', () => {
  const small = project({ 'a.js': 'x', 'SKILL.md': 'x' }).folder;
  const large = project({ 'deep/a.js': 'x' });
  for (let at = 0; at < 2001; at++) large.put(`deep/${at}.txt`, '');
  const { folder } = project({ '.claude/plugins/own.js': 'x' });
  symlinkSync(small, path.join(folder, '.claude/plugins/small'));
  assert.deepEqual(told(folder).map(([, name]) => name), ['.claude/plugins/own.js', '.claude/plugins/small/a.js']);
  symlinkSync(large.folder, path.join(folder, '.claude/plugins/large'));
  symlinkSync(large.folder, path.join(folder, '.claude/plugins/node_modules'));
  assert.deepEqual(told(folder).map(([, name, runs]) => [name, runs]), [
    ['.claude/plugins/large', `→ ${large.folder}`], ['.claude/plugins/node_modules', `→ ${large.folder}`], ['.claude/plugins/own.js', 'x'], ['.claude/plugins/small/a.js', 'x'],
  ]);
  symlinkSync(large.folder, path.join(small, 'further'));
  const by = project({}).folder;
  mkdirSync(path.join(by, '.claude/plugins'), { recursive: true });
  symlinkSync(small, path.join(by, '.claude/plugins/small'));
  assert.deepEqual(told(by).map(([, name, runs]) => [name, runs]), [['.claude/plugins/small', `→ ${small}`]], 'also where only a second link leads to it');
  const whole = project({}).folder;
  symlinkSync(large.folder, path.join(whole, '.claude'));
  mkdirSync(path.join(large.folder, 'plugins'));
  symlinkSync(large.folder, path.join(large.folder, 'plugins/again'));
  assert.deepEqual(told(whole).map(([, name]) => name), ['.claude/plugins'], 'also where the folder of the agent is itself the link');
});

test('installed packages count as one thing by what is in them, the same in each copy, and hide nothing beside them', () => {
  const files = { '.opencode/plugins/a.js': 'x', '.opencode/package.json': {}, ...Object.fromEntries(Array.from({ length: 600 }, (_, at) => [`.opencode/node_modules/p/${at}.js`, 'x'])) };
  const opencode = abouts().find(({ id }) => id === 'opencode')!.places!;
  const look = (folder: string) => bringsOf(opencode, folder, { home, environment: {} });
  const { folder, put } = project(files);
  assert.deepEqual(look(folder).map(({ name }) => name), ['.opencode/node_modules', '.opencode/package.json', '.opencode/plugins/a.js']);
  const agreed = look(folder).map(({ id }) => id);
  assert.ok(mayLoad(look(project(files).folder), agreed));
  for (const name of ['.opencode/plugins/a.js', '.opencode/node_modules/p/599.js']) {
    put(name, 'y');
    assert.ok(!mayLoad(look(folder), agreed), name);
    put(name, 'x');
    assert.ok(mayLoad(look(folder), agreed));
  }
});
