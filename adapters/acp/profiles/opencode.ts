import { closeSync, existsSync, fstatSync, mkdirSync, openSync, readdirSync, readSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Stands } from '../../../protocol/events.ts';
import { hasOurName } from '../../brings.ts';
import { personsFiles } from '../../fence.ts';
import { readOpenCodeGo } from '../limits.ts';
import { opencodePlaces } from '../places/opencode.ts';
import { fieldsOf, type Aside, type Profile } from '../profile.ts';
import { opencodePast } from './opencode-past.ts';
import { configFor, house, ownOf, plainName } from './opencode-rules.ts';

const dataOf = (environment: NodeJS.ProcessEnv) => path.join(environment.XDG_DATA_HOME || path.join(environment.HOME ?? os.homedir(), '.local/share'), 'opencode');

/** The end of its log, which grows for weeks. */
const mostLog = 256 * 1024;
function endOfLog(environment: NodeJS.ProcessEnv): string {
  let log: number | undefined;
  try {
    log = openSync(path.join(dataOf(environment), 'log/opencode.log'), 'r');
    const { size } = fstatSync(log);
    const bytes = Buffer.alloc(Math.min(size, mostLog));
    return bytes.toString('utf8', 0, readSync(log, bytes, 0, bytes.length, size - bytes.length));
  } catch {
    return '';
  } finally {
    if (log !== undefined) closeSync(log);
  }
}

/** `paused` also when its reviewer says that it is blocked: then the reason says so. */
const goalStands = new Map<unknown, Stands>([['active', 'at-work'], ['paused', 'paused'], ['complete', 'reached']]);

const childStates: Record<string, 'working' | 'ok' | 'failed'> = { created: 'working', running: 'working', completed: 'ok', interrupted: 'failed', failed: 'failed' };

/** `tools.docs.find(` or `tools["team-docs"]["find"](`; what stands in quotes elsewhere is only words. */
const inCode = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\btools((?:\.\w+|\[(?:"[^"]*"|'[^']*')\])+)\s*\(/g;
/** It reaches tool servers, ours too, through one tool that runs code. */
function toolsIn(code: string): string[] {
  const paths = [...code.matchAll(inCode)].flatMap(([, path]) => (path ? [path.match(/[\w-]+/g)!.join('.')] : []));
  return [...new Set(paths)];
}

export const opencode: Profile = {
  id: 'opencode',
  label: 'OpenCode',
  places: opencodePlaces,
  commands: [['opencode', 'acp']],
  home: 'https://opencode.ai',
  installBy: 'curl -fsSL https://opencode.ai/v2/install | bash',
  abilities: {
    steer: true, resume: true, branch: true, cutBack: false, images: true, changeInChat: true, fold: true, nativeGoal: true, handsOff: true,
    permissions: ['ask', 'edits', 'free', 'read', 'plan'], asks: ['permission', 'question', 'plan', 'form'], ownHelpers: 'can-switch-off', skills: 'as-text', tools: 'mcp', fence: 'ours', beginsAs: true, copyInTerminal: 'opencode --session {session} --fork', signOut: 'opencode auth logout',
    ...(process.platform !== 'win32' && { sharesTerminal: true as const }),
  },
  signIn: 'opencode auth login',
  // Without `--standalone` this would start a service of its own that stays.
  signedIn: { words: ['auth', 'list', '--format', 'json', '--standalone'], read: (code, said) => (code === 0 && said.trim().startsWith('[') ? JSON.parse(said).length > 0 || 'free' : null) },
  // Of its own plan, "Go". What other providers in it say of theirs nobody tells.
  limits: { read: readOpenCodeGo, at: 'opencode.ai' },
  mayProbe: true,
  modes: { ask: `${house}-ask`, edits: `${house}-edits`, free: `${house}-free`, read: `${house}-read`, plan: 'plan' },
  // Its sign-in and its chats lie together. What it fetches to run goes into the fence's own cache.
  ownData({ home, environment }) {
    const at = (name: string, usual: string) => path.join(environment[name] || path.join(home, usual), 'opencode');
    const [share, config] = [at('XDG_DATA_HOME', '.local/share'), at('XDG_CONFIG_HOME', '.config')];
    // It wants to make this one at each start, and may not.
    mkdirSync(config, { recursive: true });
    return { write: [share, at('XDG_STATE_HOME', '.local/state')], closed: [path.join(share, 'bin'), config, path.join(home, '.opencode'), ...personsFiles(opencodePlaces.person({ home, environment, project: null }))] };
  },
  standsFor: { build: 'ask' },
  modesComeLate: true,
  asksForCommands: true,
  canBeBare: true,
  start({ start, environment, isBare }) {
    // The switch leaves the project's instructions out as well, so they are named one by one.
    const texts = isBare ? ['AGENTS.md', 'CLAUDE.md'].map((name) => path.join(start.folder, name)).filter((file) => existsSync(file)).slice(0, 1) : [];
    const home = environment.HOME ?? os.homedir();
    const settings = path.join(environment.XDG_CONFIG_HOME || path.join(home, '.config'), 'opencode');
    const own = { ...ownOf(start.folder, settings, isBare), hasOurName: hasOurName(opencodePlaces, start.folder, { home, environment }) };
    const config = configFor(environment.OPENCODE_CONFIG_CONTENT, start, texts, own);
    return { environment: { OPENCODE_CONFIG_CONTENT: config, ...(isBare && { OPENCODE_DISABLE_PROJECT_CONFIG: '1' }) } };
  },
  openShared: async (...given) => (await import('./opencode-shared.ts')).openShared(...given),
  capabilities: { _meta: { 'opencode/child-session-updates': true } },
  steer: 'request',
  fold: '/compact',
  hands: false,
  outside: true,
  past: opencodePast,
  widens: [],
  questionTool: 'question',
  whyNotLetIn(session, since, environment) {
    const line = endOfLog(environment).split('\n').findLast((one) => one.includes(' level=ERROR ') && one.includes(`sessionID=${session}`));
    const at = Date.parse(/^timestamp=(\S+)/.exec(line ?? '')?.[1] ?? '');
    // Its first line, without the name of the error; quotes are escaped in it.
    const cause = /cause="[\w.]+: ((?:\\[^n]|[^\\"])+)/.exec(line ?? '')?.[1];
    return cause && at >= since ? cause.replace(/\\(.)/g, '$1') : null;
  },
  named: ({ name, title, input }) => ((name ?? title) === 'execute' && typeof input.code === 'string' && toolsIn(input.code).join(', ')) || undefined,
  helperName: plainName,
  madeNew: (call) => call.text.startsWith('Created file'),
  background(call) {
    const told = fieldsOf(fieldsOf(call.output).metadata);
    if (told.status !== 'running') return null;
    if (typeof told.sessionID === 'string') return { id: told.sessionID, kind: 'helper' };
    if (typeof told.shellID !== 'string') return null;
    return { id: told.shellID, kind: 'command', ...(typeof told.pid === 'number' && { pid: told.pid }) };
  },
  /** `<data>/shell/<of its folder>/<id>.out` */
  printsTo(id, environment) {
    const shells = path.join(dataOf(environment), 'shell');
    if (!existsSync(shells)) return undefined;
    return readdirSync(shells).map((name) => path.join(shells, name, `${id}.out`)).find((file) => existsSync(file));
  },
  childOf(meta) {
    const { id } = fieldsOf(meta['opencode/child-session']);
    return typeof id === 'string' ? id : null;
  },
  childNote(method, params) {
    const state = childStates[String(params.status)];
    if (method !== 'opencode/session/child_update' || !state) return [];
    return [{ type: 'child', session: String(params.childSessionId), title: String(params.title ?? ''), state }];
  },
  aside(meta) {
    const told: Aside[] = [];
    const retry = fieldsOf(meta['opencode/retry']);
    if (retry.attempt !== undefined) told.push({ type: 'said', key: 'retry', level: 'info', text: `Tries again (${String(retry.attempt)}): ${String(fieldsOf(retry.error).message ?? 'no reason given')}` });
    if ('opencode/goal' in meta) {
      const { objective, status, reason } = fieldsOf(meta['opencode/goal']);
      told.push(typeof objective === 'string'
        ? { type: 'native-goal', text: objective, ...(typeof status === 'string' && { state: status }), stands: goalStands.get(status) ?? 'unknown', ...(typeof reason === 'string' && { reason }) }
        : { type: 'native-goal', text: null });
    }
    return told;
  },
};
