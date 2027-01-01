import path from 'node:path';

import type { AgentOptions, Permission, StartInput } from '../../protocol/commands.ts';
import { newId } from '../../protocol/ids.ts';
import type { ModelChoice } from '../contract.ts';
import { closedFor } from './account.ts';

type Sandbox = 'read-only' | 'workspace-write' | 'fenced' | 'danger-full-access';
interface Freedom { sandbox: Sandbox; approvalPolicy: 'on-request' | typeof onlyQuestions; approvalsReviewer: 'user' | 'auto_review' }

/**
 * Like `never`, but the questions of MCP servers reach the person: with `never` Codex declines them unseen (0.180). It also asks before a tool of
 * an MCP server then, which `never` decides by itself; `open.ts` gives the same answer.
 */
const onlyQuestions = { granular: { sandbox_approval: false, rules: false, skill_approval: false, request_permissions: false, mcp_elicitations: true } };

const freedoms: Record<Permission, Freedom> = {
  ask: { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  edits: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  auto: { sandbox: 'workspace-write', approvalPolicy: 'on-request', approvalsReviewer: 'auto_review' },
  free: { sandbox: 'danger-full-access', approvalPolicy: onlyQuestions, approvalsReviewer: 'user' },
  read: { sandbox: 'read-only', approvalPolicy: onlyQuestions, approvalsReviewer: 'user' },
  plan: { sandbox: 'read-only', approvalPolicy: 'on-request', approvalsReviewer: 'user' },
  fenced: { sandbox: 'fenced', approvalPolicy: onlyQuestions, approvalsReviewer: 'user' },
};

/** The features that give the model a tool, besides those that come with an environment. */
export const withoutTools = Object.fromEntries(['shell_tool', 'unified_exec', 'multi_agent', 'multi_agent_v2', 'image_generation', 'goals', 'plugins', 'apps', 'memories', 'sleep_tool', 'browser_use', 'computer_use', 'tool_suggest', 'view_image'].map((name) => [name, false]));
/** No environment is there for a shell or a patch (`StartInput.handsOff`). It stands with each turn too: a thread that is taken up again would have the one of its folder. */
const withoutHands = { environments: [] };
/** And nothing of the person's runs here. Its own goal touches no file. */
const { goals: _, ...othersOff }: Record<string, boolean> = withoutTools;

/** What Codex runs with when nothing is chosen: its answer to the start of the thread. */
export interface Defaults { model: string; effort: string | null }

/** Always said: left out, the person's own setting for the terminal counts and may bill fast. */
const tierOf = ({ fast }: AgentOptions) => (fast ? 'priority' : 'default');

/**
 * Our own names for the sandboxes. Only one with a name can keep a place from being read. No profile and no file of a project can know them: what those say
 * of a sandbox with the same name would be laid into ours.
 */
const [reads, works, fenced] = ['read', 'work', 'fence'].map((name) => `cindertrack-${name}-${newId()}`) as [string, string, string];
/** The sandbox of a thread or a turn by its name, where something is closed. Codex takes a name or a policy, and never both. */
const nameFor = (sandbox: Sandbox, closed: StartInput['closed'] = []) => (sandbox === 'fenced' ? fenced : closed.length === 0 || sandbox === 'danger-full-access' ? null : sandbox === 'read-only' ? reads : works);

/** The same sandboxes, but with our own data closed. A place counts more than the folder it lies in, so what is open there is named again; no pattern can open one. */
function profilesFor(closed: NonNullable<StartInput['closed']>, writable: string[], fence: StartInput['fence'], signIns: string[]) {
  const others = signIns.map((one) => [one, 'deny']);
  const filesystem = Object.fromEntries([...others, ...closed.flatMap(({ folder, open }) => [[folder, 'deny'], ...open.filter((one) => !one.includes('*')).map((one) => [path.join(folder, one), 'read'])])]);
  return {
    [reads]: { extends: ':read-only', filesystem },
    ...(fence && { [fenced]: {
      // The one for working lets it write into `/tmp` as well.
      extends: ':read-only', network: { enabled: true },
      filesystem: Object.fromEntries([...others, ...fence.hidden.map((one) => [one, 'deny']), ...fence.shown.map((one) => [one, 'read']), ...fence.write.map((one) => [one, 'write']), ...fence.closed.map((one) => [one, 'read'])]),
    } }),
    [works]: { extends: ':workspace', filesystem: { ...filesystem, ...Object.fromEntries(writable.map((folder) => [folder, 'write'])) } },
  };
}

/** What these settings of a thread are called here. They may be those of the person, who has chosen something of their own in Codex's program: then the one that comes nearest. */
export function permissionIn({ approvalPolicy, approvalsReviewer, sandboxPolicy: { type }, activePermissionProfile: profile, collaborationMode }: {
  approvalPolicy?: unknown; approvalsReviewer?: string | null; sandboxPolicy: { type: string }; activePermissionProfile?: { id: string } | null; collaborationMode?: { mode: string } | null;
}): Permission {
  if (collaborationMode?.mode === 'plan') return 'plan';
  if (profile?.id === fenced) return 'fenced';
  if (type === 'dangerFullAccess') return 'free';
  if (approvalsReviewer === 'auto_review') return 'auto';
  // By the name first: of a sandbox with one the plain type says little.
  if (profile?.id === works || (profile?.id !== reads && type === 'workspaceWrite')) return 'edits';
  return approvalPolicy === 'on-request' ? 'ask' : 'read';
}

/** For `thread/start`, `thread/resume` and `thread/fork`. */
export function threadParams({ folder, moreFolders, options, helpers, layers, tools, serversOff = [], closed = [], fence, as, handsOff, environment }: StartInput, projects?: object) {
  const { sandbox, ...approval } = freedoms[options.permission];
  if (options.permission === 'fenced' && !fence) throw Object.assign(new Error('No fence could be put around the agent, so it was not started.'), { code: 'no-fence' });
  const permissions = nameFor(sandbox, closed);
  return {
    cwd: folder,
    ...(handsOff && withoutHands),
    runtimeWorkspaceRoots: [folder, ...moreFolders],
    ...(options.model && { model: options.model }),
    ...approval,
    ...(permissions ? { permissions } : { sandbox }),
    serviceTier: tierOf(options),
    config: {
      // `--profile` is not for app-server (0.174), so what the profile says is said here.
      ...as?.settings,
      ...(handsOff && { features: { ...othersOff, hooks: false }, notify: [], skills: { include_instructions: false } }),
      ...((closed.length > 0 || fence) && { permissions: profilesFor(closed, moreFolders, fence, closedFor(environment)) }),
      ...(projects && { projects }),
      // Its second way of having helpers (`multi_agent_v2`) does not read `max_depth`.
      ...(helpers ? layers !== undefined && { agents: { max_depth: layers } } : { agents: { enabled: false } }),
      ...((tools || serversOff.length > 0) && {
        mcp_servers: {
          ...Object.fromEntries(serversOff.map((name) => [name, { enabled: false }])),
          // The person gave leave to these tools by switching goals on; Codex would ask before each call.
          ...(tools && { cindertrack: { url: tools.address, http_headers: { Authorization: `Bearer ${tools.token}` }, enabled_tools: tools.names, default_tools_approval_mode: 'approve' } }),
        },
      }),
    },
  };
}

const policies = {
  'read-only': () => ({ type: 'readOnly', networkAccess: false }),
  'workspace-write': (writableRoots: string[]) => ({ type: 'workspaceWrite', writableRoots, networkAccess: false, excludeTmpdirEnvVar: false, excludeSlashTmp: false }),
  // Always by its name.
  fenced: () => ({ type: 'readOnly', networkAccess: false }),
  'danger-full-access': () => ({ type: 'dangerFullAccess' }),
};

/** For every `turn/start`, always all of it: Codex keeps for the thread what was sent once, full access to the disk too. */
export function turnParams(options: AgentOptions, start: Pick<StartInput, 'moreFolders' | 'closed' | 'handsOff'>, defaults: Defaults, models: readonly ModelChoice[]) {
  const { sandbox, ...approval } = freedoms[options.permission];
  const permissions = nameFor(sandbox, start.closed);
  const model = options.model ?? defaults.model;
  const own = model === defaults.model ? defaults.effort : null;
  const effort = options.effort ?? own ?? models.find(({ id }) => id === model)?.defaultEffort ?? null;
  return {
    ...approval,
    ...(start.handsOff && withoutHands),
    ...(permissions ? { permissions } : { sandboxPolicy: policies[sandbox](start.moreFolders) }),
    model,
    ...(effort && { effort }),
    serviceTierForTurn: tierOf(options),
    // It counts more than `model` and `effort` above, and plan mode would stay on if the next turn did not say otherwise.
    collaborationMode: { mode: options.permission === 'plan' ? 'plan' : 'default', settings: { model, reasoning_effort: effort, developer_instructions: null } },
  };
}

/** For `thread/settings/update`: what a turn runs with that Codex begins by itself, for a goal. */
export function settingsOf(...of: Parameters<typeof turnParams>) {
  const { serviceTierForTurn: serviceTier, ...params } = turnParams(...of);
  return { ...params, serviceTier };
}

/** Codex takes any nonsense and fails later. `models` is empty when the provider is not OpenAI: then nothing is known. */
export function faultOf({ model, effort, fast }: AgentOptions, defaults: Defaults, models: readonly ModelChoice[]): string | null {
  if (models.length === 0) return null;
  const chosen = models.find(({ id }) => id === (model ?? defaults.model));
  if (!chosen) return model ? `Codex has no model ${model}. It has: ${models.map(({ id }) => id).join(', ')}` : null;
  if (effort && !chosen.efforts.includes(effort)) return `${chosen.label} has no effort ${effort}. It has: ${chosen.efforts.join(', ')}`;
  if (fast && !chosen.fast) return `${chosen.label} cannot run fast`;
  return null;
}
