import { existsSync, readFileSync, realpathSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { McpServer } from '@agentclientprotocol/sdk';

import type { Permission } from '../../../protocol/commands.ts';
import type { Stands } from '../../../protocol/events.ts';
import { personsFiles } from '../../fence.ts';
import { lookFor } from '../programs.ts';
import { dshPlaces } from '../places/dsh.ts';
import { fieldsOf, type Call, type Profile, type StartContext } from '../profile.ts';
import { closedGuard } from './dsh-closed.ts';
import { dshFiles, dshPast, heldBy } from './dsh-past.ts';

/** DeepSeek Harness. Its sandbox and the model that decides about pictures are fixed when it starts. */

const sandboxes: Partial<Record<Permission, [sandbox: string, approval: string]>> = {
  ask: ['read-only', 'ask'], edits: ['workspace-write', 'ask'], free: ['danger-full-access', 'never'], read: ['read-only', 'never'],
  // Its own keeps no key from being read, and one within another cannot be. So it stands behind ours alone.
  fenced: ['danger-full-access', 'never'],
};

/** Its tools for files and commands, its helpers, and what the person hooked into it (`StartInput.handsOff`). A part that this version does not have is left out by itself. */
const hands = ['bash', 'pwsh', 'jobs', 'fs', 'fs-search', 'skill', 'subagent', 'subagent-fork', 'subagent-control', 'agent-team', 'plugin-manager'].map((name) => `tool-${name}`);
/** Whatever tool another version or a plugin of the person brings is refused before it runs. */
const guard = `export const name = 'cindertrack-hands-off';
export const inject = ['tools'];
const fine = /^(?:mcp__cindertrack__\\w+|todo_write|web_search|web_fetch|(?:create|get|update)_goal)$/;
export const apply = (ctx) => void ctx.tools.guard(({ name }) => (fine.test(name) ? undefined : 'The project lies on another computer. Use the remote tools.'));
`;
const withoutHands = (write: StartContext['write']) => [
  ...[...hands, 'hooks-claude-code', 'tool-registry-ptc'].map((id) => ({ id, disabled: true })),
  { insert: [{ id: 'cindertrack-hands-off', name: write('hands-off.mjs', guard) }] },
];

function patchFor({ start, options, environment, write }: StartContext): string {
  const [mode, policy] = start.handsOff ? sandboxes.read! : sandboxes[options.permission]!;
  // A link is refused there, the real folder is not.
  const roots = start.moreFolders.filter((folder) => existsSync(folder)).map((folder) => realpathSync(folder));
  const [provider, model] = modelOf(options.model);
  return JSON.stringify([
    // A session keeps the preset it began with, also `free`, whatever is chosen when it goes on. Without presets the choice below holds.
    { id: 'permission', disabled: true },
    { id: 'sandbox-policy', config: { mode, ...(mode === 'workspace-write' && { additionalWritableRoots: roots }) } },
    { id: 'approval', config: { policy } },
    ...(start.handsOff ? withoutHands(write) : []),
    // A fence hides it by itself.
    ...(start.closed?.length && options.permission !== 'fenced' ? [{ insert: [{ id: 'cindertrack-closed', name: write('closed.mjs', closedGuard(start.closed, { folder: start.folder, home: environment.HOME || os.homedir(), runsAll: options.permission === 'free' })) }] }] : []),
    ...(model ? [{ id: 'acp', config: { provider, model } }] : []),
  ]);
}

/**
 * The plugin of OpenCode Console blocks every turn until it has made a lock in its folder and set the rights of that. So the folder is open, but for all
 * that a later start believes: its program, what it writes into the settings of dsh, and the sign-in, which names the server that all of this comes from.
 * shortcut: a sign-in that runs out has to be renewed by a start without a fence, until the plugin keeps its locks apart.
 */
const ofConsole = ['cli', 'credential.json', 'deepseek-harness.json', 'watches.json', 'auto-update.json', 'rollout-bucket', 'logs'];

/** Its models are lists written as text: `["provider","model"]`. */
function modelOf(value: string | null): string[] {
  try {
    const read: unknown = JSON.parse(value ?? '[]');
    return Array.isArray(read) ? read.map(String) : [];
  } catch {
    return [];
  }
}

/** The person's own servers, which it does not load over this protocol. One that does not start would cost the session. */
function ownServers({ start, environment, isBare }: StartContext) {
  if (start.handsOff) return { servers: [], leftOut: [] };
  const servers = new Map<string, McpServer>();
  const leftOut = new Set<string>();
  const home = environment.DSH_HOME || path.join(environment.HOME || os.homedir(), '.dsh');
  for (const file of [path.join(home, 'mcp.json'), ...(isBare ? [] : [path.join(start.folder, '.dsh', 'mcp.json')])]) {
    if (!existsSync(file)) continue;
    let listed;
    try {
      listed = fieldsOf(fieldsOf(JSON.parse(readFileSync(file, 'utf8'))).mcpServers);
    } catch {
      leftOut.add(file);
      continue;
    }
    for (const [name, value] of Object.entries(listed)) {
      const { command, args, env, url, headers, disabled } = fieldsOf(value);
      const pairs = (from: unknown) => Object.entries(fieldsOf(from)).map(([key, one]) => ({ name: key, value: String(one) }));
      servers.delete(name);
      leftOut.delete(name);
      if (disabled === true || start.serversOff?.includes(name)) continue;
      const program = typeof command === 'string' ? lookFor(command, environment) : null;
      if (program) servers.set(name, { name, command: program, args: Array.isArray(args) ? args.map(String) : [], env: pairs(env) });
      else if (typeof url === 'string') servers.set(name, { type: 'http', name, url, headers: pairs(headers) });
      else leftOut.add(name);
    }
  }
  return { servers: [...servers.values()], leftOut: [...leftOut] };
}

const goalTools = ['create_goal', 'get_goal', 'update_goal'];
const goalStands = new Map<unknown, Stands>([['active', 'at-work'], ['paused', 'paused'], ['blocked', 'stuck'], ['complete', 'reached']]);

/** Its goals are kept by tools of its model; each answers with the goal as it is then. When its rounds are used up it says nothing until the next of these. */
function goalIn({ name, title, text }: Call): ReturnType<NonNullable<Profile['goalIn']>> {
  if (!goalTools.includes(name ?? title ?? '')) return null;
  let goal: unknown;
  try {
    ({ goal } = fieldsOf(JSON.parse(text)));
  } catch {
    // Not an answer we know: then nothing is said of a goal.
    return null;
  }
  if (goal === null) return { type: 'native-goal', text: null };
  const { objective, phase, blockedReason } = fieldsOf(goal);
  if (typeof objective !== 'string') return null;
  const { message } = fieldsOf(blockedReason);
  return { type: 'native-goal', text: objective, ...(typeof phase === 'string' && { state: phase }), stands: goalStands.get(phase) ?? 'unknown', ...(typeof message === 'string' && { reason: message }) };
}

export const dsh: Profile = {
  id: 'dsh',
  label: 'DSH',
  places: dshPlaces,
  commands: [['dsh', '--profile', 'acp']],
  home: 'https://github.com/deepseek-ai/deepseek-harness',
  abilities: {
    steer: false, resume: true, branch: false, cutBack: false, images: true, changeInChat: true, fold: false, nativeGoal: true, handsOff: true,
    permissions: ['ask', 'edits', 'free', 'read'], asks: ['permission'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp', fence: 'ours',
    // Its account is on the page that `dsh web` opens, in and out.
    signOut: false,
  },
  signIn: 'dsh web',
  oldest: '0.2.0',
  mayProbe: true,
  modes: {},
  start: (context) => ({
    words: ['--patch', context.write('dsh.patch.yml', patchFor(context))],
    // It beats the choice.
    environment: { DSH_PERMISSION_MODE: undefined },
  }),
  // It has no way to delete a session, and an empty one would stay in the person's list.
  besideWords: (folder, write) => ['--patch', write('dsh.patch.yml', JSON.stringify([{ id: 'session-persistence-jsonl', config: { root: path.join(folder, 'sessions') } }]))],
  ownData({ home, environment }) {
    const own = environment.DSH_HOME || path.join(home, '.dsh');
    const desk = path.join(environment.XDG_DATA_HOME || path.join(home, '.local/share'), 'opencode-console');
    const isSetUp = path.isAbsolute(desk) && ['credential.json', 'deepseek-harness.json'].every((name) => existsSync(path.join(desk, name)));
    return { write: [own, ...(isSetUp ? [desk] : [])], closed: [...(isSetUp ? ofConsole.map((name) => path.join(desk, name)) : []), ...['config.yml', 'cordis.yml', 'cordis.patch.yml', 'hooks.json', 'plugins', 'node_modules', 'package.json'].map((name) => path.join(own, name)), ...personsFiles(dshPlaces.person({ home, environment, project: null }))] };
  },
  onlyAtStart: ['model', 'permission'],
  // What its log says counts more than the patch.
  async keepsOther(session, { permission }, environment) {
    const [mode, policy] = sandboxes[permission]!;
    const held = await heldBy(session, environment);
    return (held.mode ?? mode) === mode && (held.policy ?? policy) === policy ? null : [held.mode ?? mode, held.policy ?? policy].join(', ');
  },
  foldersAtStart: true,
  ownServers,
  canBeBare: true,
  hands: false,
  // Its list has no names, its log has.
  outside: false,
  files: dshFiles,
  past: dshPast,
  tools: {
    bash: 'execute', pwsh: 'execute', read: 'read', read_image: 'read', write: 'edit', edit: 'edit', apply_patch: 'edit', grep: 'search', glob: 'search',
    subagent: 'think', subagent_fork: 'think', web_fetch: 'fetch', todo_write: 'todo',
  },
  widens: ['sandbox_permissions'],
  reason: 'justification',
  background(call) {
    const id = /background job ([\w-]+)/.exec(call.text)?.[1];
    return id && typeof call.input.command === 'string' ? { id, kind: 'command' } : null;
  },
  goalIn,
  afterFailure: 'DSH may still hold this message and carry it out together with the next one.',
};
