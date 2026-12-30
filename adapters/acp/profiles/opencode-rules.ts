import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import type { StartInput } from '../../../protocol/commands.ts';
import { fieldsOf, trouble, type Fields } from '../profile.ts';

/**
 * OpenCode allows nearly everything by itself. So each permission is an agent of our own with its own rules, given to this process only; its
 * mode can change in a chat. Helpers do not take over the rules of who called them (seen with 2.6.7), so each has a helper of its own, and those
 * the person has defined are there once more for each permission.
 */
type Rule = 'allow' | 'ask' | 'deny';
/** The last one that fits counts, and these stand behind all of the person's: what they deny has to be said again here. */
type Rules = Record<string, Rule | Record<string, Rule>>;
interface Row { action: string; resource: string; effect: Rule }

const ourTools = 'cindertrack_*';
const look: Rules = {
  read: { '*': 'allow', '*.env': 'ask', '*.env.*': 'ask', '*.env.example': 'allow' },
  glob: 'allow', grep: 'allow', skill: 'allow', question: 'allow', [ourTools]: 'allow',
};
const rules = {
  ask: { '*': 'ask', ...look },
  // It asks for edits too, and `asking.ts` says yes: a pattern here would not see where a link leads.
  edits: { '*': 'ask', ...look },
  // Since 2.7.0 a page is read by a script. That reaches nothing by itself: whatever it calls has its own rule here.
  read: { '*': 'deny', ...look, execute: 'allow', webfetch: 'ask', websearch: 'ask', external_directory: 'ask' },
  free: { '*': 'allow' },
} satisfies Record<string, Rules>;
type Name = keyof typeof rules;
/** What becomes of a thing that the person denied as a whole and then opened again in part. Null: nothing, for it is not open here anyway. */
const opened: Record<Name, Rule | null> = { ask: 'ask', edits: 'ask', read: null, free: 'allow' };

export const house = 'cindertrack';
const helperOf = (name: string, helper = 'helper') => `${house}-${name}-${helper}`;
/** The name a person knows a helper by. */
export const plainName = (agent: string) => agent.replace(new RegExp(`^${house}-(?:${Object.keys(rules).join('|')})-`), '');

// ---- What the person has written down

function textOf(file: string): string {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
}

/** Settings may hold comments, and a comma behind the last value. Of a broken file OpenCode has no rules either. */
function settingsOf(file: string): Fields {
  const without = (text: string, what: RegExp) => text.replace(what, (_, quoted: string | undefined) => quoted ?? '');
  try {
    return fieldsOf(JSON.parse(without(without(textOf(file), /("(?:[^"\\]|\\.)*")|\/\/[^\n]*|\/\*[^]*?\*\//g), /("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g)));
  } catch {
    return {};
  }
}

/** Version 2 has a list of rows, version 1 had an object. */
function rowsOf({ permissions, permission }: Fields): Row[] {
  const older = Object.entries(fieldsOf(permission)).flatMap(([action, its]) =>
    typeof its === 'string' ? [{ action, resource: '*', effect: its }] : Object.entries(fieldsOf(its)).map(([resource, effect]) => ({ action, resource, effect })));
  return [...older, ...(Array.isArray(permissions) ? permissions.map(fieldsOf) : [])]
    .filter((row): row is Row & Fields => typeof row.action === 'string' && typeof row.resource === 'string' && ['allow', 'ask', 'deny'].includes(String(row.effect)));
}

interface Defined { name: string; description: string; prompt: string; model?: string }

/** Helpers the person has written down. One with rules or tools of its own is left out: said again here it would have ours in their place. */
function definedIn(folder: string): Defined[] {
  const files = existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.md')) : [];
  return files.flatMap((file) => {
    const [, head = '', prompt = ''] = /^---\r?\n([^]*?)\r?\n---\r?\n?([^]*)$/.exec(textOf(path.join(folder, file))) ?? [];
    const fields = Object.fromEntries([...head.matchAll(/^(\w+):[ \t]*(.*?)[ \t]*$/gm)].map(([, name, value]) => [name!, value!.replace(/^(["'])(.*)\1$/, '$2')]));
    const isOurs = fields.mode !== 'primary' && fields.disabled !== 'true' && !['permission', 'permissions', 'tools'].some((name) => name in fields);
    return isOurs && prompt.trim() ? [{ name: path.basename(file, '.md'), description: fields.description || file, prompt: prompt.trim(), ...(fields.model && { model: fields.model }) }] : [];
  });
}

/** Version 2 has them one deeper, and reads both. */
function serversIn({ mcp }: Fields): Fields {
  const { servers, ...older } = fieldsOf(mcp);
  return { ...older, ...fieldsOf(servers) };
}

/** The folders in which OpenCode looks for settings of a project: the outermost first. */
function foldersTo(folder: string): string[] {
  const found = [folder];
  for (let at = folder; !existsSync(path.join(at, '.git')) && path.dirname(at) !== at; ) found.unshift((at = path.dirname(at)));
  return found;
}

/** `hasOurName`: a tool server beside ours may be called like it, so the name is no leave. */
export interface Own { rows: Row[]; helpers: Defined[]; hasOurName?: boolean; /** The tool servers of the person, by name, as they have written them down. */ servers?: Fields }

/** `isBare`: nobody has agreed to what the project's folder brings along. What it denies counts all the same, and only that. */
export function ownOf(folder: string, settings: string, isBare: boolean): Own {
  const rowsIn = (at: string) => ['opencode.json', 'opencode.jsonc'].flatMap((name) => rowsOf(settingsOf(path.join(at, name))));
  const brought = foldersTo(folder).flatMap((at) => [at, path.join(at, '.opencode')]).flatMap(rowsIn);
  const helpers = [settings, ...(isBare ? [] : foldersTo(folder).map((at) => path.join(at, '.opencode')))].flatMap((at) => ['agent', 'agents'].flatMap((name) => definedIn(path.join(at, name))));
  return {
    servers: Object.assign({}, ...['opencode.json', 'opencode.jsonc'].map((name) => serversIn(settingsOf(path.join(settings, name))))),
    rows: [...rowsIn(settings), ...brought.filter(({ effect }) => !isBare || effect === 'deny')],
    // The one that lies nearest counts.
    helpers: [...new Map(helpers.filter(({ name }) => name !== 'helper').map((helper) => [helper.name, helper])).values()],
  };
}

// ---- What this process is given

type Of = Pick<StartInput, 'closed' | 'folder'>;
type ByPlace = Record<string, Rule>;

/**
 * Our own data, and what of it is for the agent, which has the rule of all else. The last pattern that fits counts, and a "*" goes over folders. A path is
 * given whole or as seen from the project, by its version, so both stand there.
 */
function closedTo({ closed = [], folder: project }: Of, rule: Rule, files = '*'): ByPlace {
  const both = (folder: string, one: string, its: Rule) => [[path.join(folder, one, files), its], [path.join(path.relative(project, folder), one, files), its]];
  return Object.fromEntries(closed.flatMap(({ folder, open }) => [...both(folder, '', 'deny'), ...open.flatMap((one) => both(folder, one, rule))]));
}

/** Whether one text can fit both patterns. */
export function meet(a: string, b: string): boolean {
  const seen = new Set<string>();
  const from = (i: number, j: number): boolean => {
    if (seen.has(`${i} ${j}`)) return false;
    seen.add(`${i} ${j}`);
    if (i === a.length && j === b.length) return true;
    if (a[i] === '*') return from(i + 1, j) || (j < b.length && from(i, j + 1));
    if (b[j] === '*') return from(i, j + 1) || (i < a.length && from(i + 1, j));
    return i < a.length && j < b.length && (a[i] === b[j] || a[i] === '?' || b[j] === '?') && from(i + 1, j + 1);
  };
  return from(0, 0);
}

/** One more row behind those there are. Whoever wrote it, it does not open our own data. */
function put(its: ByPlace, resource: string, rule: Rule, of: Of): ByPlace {
  // Behind a "*" nothing before it counts, so ours is said again.
  if (resource === '*') return rule === 'deny' ? { '*': rule } : { '*': rule, ...closedTo(of, rule) };
  const { [resource]: _, ...before } = its;
  // Then it is asked for, and `asking.ts` says no to what is ours. A "no" behind it would also take back what was denied in our folders of chats.
  const isOurs = rule === 'allow' && Object.keys(closedTo(of, rule)).some((one) => meet(resource, one));
  return { ...before, [resource]: isOurs ? 'ask' : rule };
}
const byPlace = (rule: Rule | ByPlace | undefined): ByPlace => (typeof rule === 'string' ? { '*': rule } : (rule ?? {}));

/** An "allow" of the person loosens nothing here: what may be done in a chat is chosen in the chat. */
function withOwn(ours: Rules, rows: readonly Row[], opens: Rule | null, of: Of): Rules {
  const all: Rules = { ...ours };
  const denied = new Set<string>();
  for (const { action, resource, effect } of rows) {
    if (effect === 'deny') denied.add(action);
    const its = effect === 'deny' ? 'deny' : !denied.has(action) ? null : action === 'skill' ? 'allow' : opens;
    if (its === null) continue;
    // Behind all others, which a second "*" would not stand.
    const name = action === '*' ? '**' : action;
    all[name] = put(byPlace(all[name]), resource, its, of);
  }
  // Its own server has every chat of the person, and takes a "yes" to what another chat was asked. So this stands behind all rows, whoever wrote them.
  const { opencode_api: _, ...others } = all;
  return { ...others, opencode_api: 'deny' };
}

/** The person's own configuration in the same variable is kept. */
export function configFor(given: string | undefined, start: Pick<StartInput, 'helpers' | 'closed' | 'folder' | 'as' | 'handsOff'>, instructions: string[], { rows: written, helpers, hasOurName, servers = {} }: Own): string {
  const { helpers: hasHelpers } = start;
  const prompt = start.as?.words;
  const shut = (rule: Rule): ByPlace => put({}, '*', rule, start);
  /** Where a tool goes: into a file it reads or writes, or out of the project, as a search does. */
  const placesOf = (name: Name): Rules => (name === 'free'
    ? { read: shut('allow'), edit: shut('allow'), external_directory: shut('allow') }
    // The row that opens examples would open those among our own data too.
    : { read: { ...shut('allow'), ...(look.read as ByPlace), '*': 'allow', ...closedTo(start, 'allow', '*.env.example') }, external_directory: shut('ask'), ...(hasOurName && { [ourTools]: 'ask' }) });
  let config: Fields;
  try {
    config = fieldsOf(JSON.parse(given || '{}'));
  } catch {
    // Without our rules nothing would be asked, so it is not started.
    throw trouble('bad-config', 'OPENCODE_CONFIG_CONTENT is no JSON, so the rules for permissions cannot be added to it.');
  }
  if (start.handsOff) {
    // Whatever tool there is, its own, one of a plugin or of a server, is shut but these.
    const only = (name: Name): Rules => ({ '*': 'deny', execute: 'allow', question: 'allow', todowrite: 'allow', websearch: 'allow', webfetch: name === 'free' ? 'allow' : 'ask', [ourTools]: hasOurName ? 'ask' : 'allow' });
    const names: [string, Name][] = [...(Object.keys(rules) as Name[]).map((name): [string, Name] => [`${house}-${name}`, name]), ['plan', 'read'], ['build', 'read']];
    // Only a whole one takes the place of theirs.
    const theirs = Object.fromEntries(Object.entries({ ...servers, ...serversIn(config) }).map(([name, one]) => [name, { ...fieldsOf(one), enabled: false, disabled: true }]));
    return JSON.stringify({ ...config, mcp: { ...theirs, servers: theirs }, agent: Object.fromEntries(names.map(([agent, name]) => [agent, { mode: 'primary', permission: only(name) }])) });
  }
  const rows = [...written, ...rowsOf(config)];
  const call = (name: string): Rules => ({ subagent: hasHelpers ? { '*': 'deny', ...Object.fromEntries(['helper', ...helpers.map((one) => one.name)].map((one) => [helperOf(name, one), 'allow'])) } : 'deny' });
  const agents: Fields = {};
  for (const name of Object.keys(rules) as Name[]) {
    agents[`${house}-${name}`] = { mode: 'primary', ...(prompt && { prompt }), permission: withOwn({ ...rules[name], ...placesOf(name), ...call(name) }, rows, opened[name], start) };
    if (!hasHelpers) continue;
    const permission = withOwn({ ...rules[name], ...placesOf(name), question: 'deny', subagent: 'deny' }, rows, opened[name], start);
    agents[helperOf(name)] = { mode: 'subagent', description: 'Does a task of several steps on its own.', permission };
    for (const { name: helper, ...its } of helpers) agents[helperOf(name, helper)] = { mode: 'subagent', ...its, permission };
  }
  const own = fieldsOf(config.agent);
  // Of version 2, beside which ours would not count.
  const { permissions: _, ...plan } = fieldsOf(own.plan);
  const { permissions: __, ...build } = fieldsOf(own.build);
  // What the person has allowed it for planning counts, but its own mode for that lets every command run.
  const planning = rowsOf(fieldsOf(own.plan)).reduce<Rules>((its, { action, resource, effect }) => ({ ...its, [action]: put(byPlace(its[action]), resource, effect, start) }), placesOf('read'));
  const { shell: ___, subagent: ____, ...others } = planning;
  agents.plan = { ...plan, ...(prompt && { prompt }), permission: withOwn({ ...others, shell: 'ask', ...call('read') }, rows, null, start) };
  // Where it goes by itself when a plan is agreed. We never choose it, and there too it has to ask.
  agents.build = { ...build, permission: withOwn({ ...rules.ask, ...placesOf('ask'), ...call('ask') }, rows, 'ask', start) };
  const texts = [...(Array.isArray(config.instructions) ? config.instructions : []), ...instructions];
  return JSON.stringify({ ...config, ...(texts.length && { instructions: texts }), agent: { ...own, ...agents } });
}
