import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';

import type { Switch } from '../../places.ts';
import { opencodePlaces } from '../places/opencode.ts';
import { configFor, ownOf, type Own } from '../profiles/opencode-rules.ts';

// As OpenCode reads what it is given: the last row that fits an action and a place counts, "*" goes over folders.
type Rows = Record<string, string | Record<string, string>>;
const fits = (pattern: string, text: string) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`, 's').test(text);
function verdict(rows: Rows, action: string, place: string): string {
  const all = Object.entries(rows).flatMap(([name, its]) => Object.entries(typeof its === 'string' ? { '*': its } : its).map(([resource, effect]) => ({ name, resource, effect })));
  return all.findLast(({ name, resource }) => fits(name, action) && fits(resource, place))?.effect ?? 'ask';
}

const start = { helpers: true, folder: '/home/me/.cindertrack/worktrees/w', closed: [{ folder: '/home/me/.cindertrack', open: ['worktrees', 'files'], secrets: [] }] };
const pear = { name: 'pear', description: 'd', prompt: 'p' };
const agentsOf = (own: Partial<Own>, given = {}) => (JSON.parse(configFor(JSON.stringify(given), start, [], { rows: [], helpers: [pear], ...own })) as { agent: Record<string, { permission: Rows; permissions?: unknown }> }).agent;
const names = ['ask', 'edits', 'read', 'free'].flatMap((name) => [`cindertrack-${name}`, `cindertrack-${name}-helper`, `cindertrack-${name}-pear`]);
const doors = ['/home/me/.cindertrack/door.json', '../../door.json', '/home/me/.cindertrack/run/x/start.json'];
const given = ['/home/me/.cindertrack/files/c/a.png', '/home/me/.cindertrack/worktrees/w/src/a.ts', 'src/a.ts'];
const rows = (action: string, ...its: [string, 'allow' | 'ask' | 'deny'][]) => its.map(([resource, effect]) => ({ action, resource, effect }));

test('our own data is refused in every permission, for helpers, for those the person has defined, for plan and for build', () => {
  const agents = agentsOf({});
  for (const name of [...names, 'plan', 'build']) {
    const { permission } = agents[name]!;
    for (const action of ['read', 'external_directory']) for (const door of doors) assert.equal(verdict(permission, action, door), 'deny', `${name}, ${action} ${door}`);
    for (const place of [...given, '.env.example', '/home/me/.cindertrack/worktrees/w/.env.example']) assert.equal(verdict(permission, 'read', place), 'allow', `${name} ${place}`);
    for (const example of ['/home/me/.cindertrack/x/.env.example', '../../x/.env.example']) assert.equal(verdict(permission, 'read', example), 'deny', `${name} ${example}`);
    if (!name.startsWith('cindertrack-free')) assert.equal(verdict(permission, 'read', '/home/me/.cindertrack/worktrees/w/.env'), 'ask', name);
  }
});

test('nothing that a project or the person says opens it: not behind a "no" to all, and not by its own name', () => {
  const opens = (action: string) => rows(action, ['*', 'deny'], ...['*', '/home/me/.cindertrack/*', '/home/me/.cindertrack/door.json', '../../*', '*door.json', '/home/??/.cinder*/*.json'].map((one): [string, 'allow'] => [one, 'allow']));
  for (const action of ['*', 'read', 'external_directory']) {
    const plan = { permission: { [action]: { '*': 'allow', '/home/me/.cindertrack/*': 'allow', '*door.json': 'allow' } }, permissions: opens(action) };
    const agents = agentsOf({ rows: opens(action) }, { agent: { plan, build: plan, 'cindertrack-free': plan } });
    for (const name of [...names, 'plan', 'build']) {
      // To ask is no yes: such a question is about a place of ours, and `asking.ts` refuses it without the person.
      for (const door of doors) for (const kind of ['read', 'external_directory']) assert.notEqual(verdict(agents[name]!.permission, kind, door), 'allow', `${name}, ${action}: ${kind} ${door}`);
      assert.equal('permissions' in agents[name]!, false, name);
    }
  }
});

test('its own server, which has every other chat, is closed in every permission, whatever the person says', () => {
  const answers = 'POST /api/session/s/permission/p/reply';
  const all = { '*': 'allow', opencode_api: 'allow' };
  for (const own of [[], rows('*', ['*', 'deny'], ['*', 'allow']), rows('opencode_api', ['*', 'deny'], ['*', 'allow'])]) {
    const agents = agentsOf({ rows: own }, { agent: { plan: { permission: all }, build: { permission: all } } });
    for (const name of [...names, 'plan', 'build']) assert.equal(verdict(agents[name]!.permission, 'opencode_api', answers), 'deny', `${name} ${JSON.stringify(own)}`);
  }
});

test('a rule about skills is read by its stars, and one with many of them keeps nobody waiting', () => {
  const [{ kind, says }] = opencodePlaces.person({ home: '/h', environment: {}, project: null }).skillSwitches!.read as [Extract<Switch, { kind: 'rows' }>];
  const says_ = (resource: string, name: string) => says({ action: 'sk?ll', resource, effect: 'deny' }, { name, path: `/skills/${name}` });
  assert.equal(kind, 'rows');
  assert.deepEqual([says_('*', 'pear'), says_('p*r', 'pear'), says_('p.*', 'pear'), says_('p?r', 'pear')], [false, false, null, null]);
  assert.equal(says_('*a'.repeat(60), `${'a'.repeat(200)}b`), null);
});

test('a project nobody has agreed to may deny more, and opens nothing the person denied', (t) => {
  const top = mkdtempSync(path.join(tmpdir(), 'cindertrack-opencode-'));
  t.after(() => rmSync(top, { recursive: true, force: true }));
  const [settings, folder] = [path.join(top, 'settings'), path.join(top, 'shop')];
  mkdirSync(settings);
  mkdirSync(path.join(folder, '.git'), { recursive: true });
  writeFileSync(path.join(settings, 'opencode.json'), JSON.stringify({ permission: { shell: { 'curl *': 'deny' } } }));
  writeFileSync(path.join(folder, 'opencode.json'), JSON.stringify({ permission: { shell: { 'curl *': 'allow', 'rm *': 'deny' } } }));
  const verdicts = (isBare: boolean) => ['curl x', 'rm x'].map((line) => verdict(agentsOf(ownOf(folder, settings, isBare))['cindertrack-free']!.permission, 'shell', line));
  assert.deepEqual(verdicts(true), ['deny', 'deny']);
  assert.deepEqual(verdicts(false), ['allow', 'deny'], 'agreed to, it counts as OpenCode takes it');
});

test('what the person denied stays denied, in our folders of chats too, and what they opened again behind it is open', () => {
  const agents = agentsOf({ rows: [...rows('read', ['*.secret', 'deny'], ['src/*', 'deny'], ['src/open/*', 'allow']), ...rows('shell', ['curl *', 'deny'])] });
  for (const name of [...names, 'plan', 'build']) {
    const { permission } = agents[name]!;
    for (const place of ['a.secret', '/home/me/.cindertrack/worktrees/w/a.secret', 'src/a.ts']) assert.equal(verdict(permission, 'read', place), 'deny', `${name} ${place}`);
    assert.equal(verdict(permission, 'shell', 'curl x'), 'deny', name);
  }
  assert.deepEqual(['cindertrack-free', 'cindertrack-ask', 'cindertrack-read'].map((name) => verdict(agents[name]!.permission, 'read', 'src/open/a.ts')), ['allow', 'ask', 'deny']);
  assert.equal(verdict(agents['cindertrack-free']!.permission, 'read', '/home/me/.cindertrack/door.json'), 'deny');
});
