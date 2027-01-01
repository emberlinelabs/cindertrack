import type { Options, Settings } from '@anthropic-ai/claude-agent-sdk';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { AgentOptions, Permission, StartInput } from '../../protocol/commands.ts';
import { closedWords, wantsClosed } from '../closed.ts';
import { fenceWith, mayWrite } from '../fence.ts';
import { actOf, isFields } from './acts.ts';
import { trouble } from './asks.ts';
import { payingAs } from './environment.ts';
import { settingsOf } from './places.ts';
import { changesNothing } from './reading.ts';

/** What Claude goes by in a chat, whether the SDK starts it or its own program runs in a terminal (`terminal.ts`). */

export const modes = {
  ask: 'default', edits: 'acceptEdits', auto: 'auto', free: 'bypassPermissions', plan: 'plan',
  // The rest of it is done by a hook, see `gateOf`.
  read: 'default',
  // Its fence is switched on beside it, see `fenceOf`.
  fenced: 'acceptEdits',
} as const satisfies Record<Permission, string>;
/** Undefined: it is what this chat has already, or a mode we have no name for. */
export function permissionIn(mode: string | undefined, now: Permission, isInFence = false): Permission | undefined {
  if (!mode || mode === modes[now]) return undefined;
  return isInFence && mode === modes.fenced ? 'fenced' : Object.entries(modes).find(([, one]) => one === mode)?.[0] as Permission | undefined;
}

const efforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof efforts)[number];
export function effortOf(effort: string): Effort {
  const known = efforts.find((one) => one === effort);
  if (!known) throw trouble('wrong-option', `There is no effort "${effort}"`);
  return known;
}

/** What the project's own settings forbid, or want asked about: that holds also where nothing else of them does. */
function limitsOf(folder: string): { deny: string[]; ask: string[] } {
  const limits = { deny: [] as string[], ask: [] as string[] };
  for (const file of settingsOf(folder)) {
    try {
      const { permissions } = JSON.parse(fs.readFileSync(file, 'utf8')) as { permissions?: Record<string, unknown> };
      for (const how of ['deny', 'ask'] as const) if (Array.isArray(permissions?.[how])) limits[how].push(...permissions[how].filter((row) => typeof row === 'string'));
    } catch {
      // Not there, or not for Claude to read either.
    }
  }
  return limits;
}

/** Claude leaves these out also where it searches a folder above, and in the commands for files it knows. It takes no exceptions, so only what is secret is named; '' is the place itself. */
const secretsOf = (closed: StartInput['closed'] = []) => closed.flatMap(({ folder, open, secrets }) => secrets.flatMap((one) => around(folder, one, open)).flatMap((one) => ['Read', 'Edit'].map((how) => `${how}(/${folder}${one && `/${one}`})`)));
/** All that is closed in this folder, where something in it is open: what the agent of an account keeps lies between what is secret. A link leads to the person's own files. What comes later is held by `gateOf`. */
function around(folder: string, name: string, open: readonly string[]): string[] {
  const top = name.endsWith('/**') ? name.slice(0, -3) : '';
  if (!top || !open.some((one) => one.startsWith(`${top}/`))) return [name];
  return fs.readdirSync(path.join(folder, top), { withFileTypes: true }).filter((one) => !one.isSymbolicLink()).map((one) => ({ at: `${top}/${one.name}`, isFolder: one.isDirectory() }))
    .filter(({ at }) => !open.includes(at)).flatMap(({ at, isFolder }) => (isFolder ? around(folder, `${at}/**`, open) : [at]));
}

/** Claude's own fence, around its commands: an edit is looked at in `gateOf`. The network stays open. */
export function fenceOf(fence: StartInput['fence']): Options['sandbox'] {
  const { write, closed, hidden, shown } = fenceWith({ fence }, { write: [], closed: [] });
  return {
    enabled: true, failIfUnavailable: true, autoAllowBashIfSandboxed: true, allowUnsandboxedCommands: false,
    network: { allowedDomains: ['*'], allowLocalBinding: true },
    filesystem: { allowWrite: write, denyWrite: [...closed, ...hidden], denyRead: hidden, allowRead: [...shown, ...write] },
  };
}

/** Told here, never in the person's own file. `isBare`: it runs without what the folder brings. `folder`: that of its temporary files. */
export function settingsFor(start: StartInput, { options, isBare, isClosedTo, folder, given, more }: {
  options: AgentOptions; isBare: boolean; isClosedTo: StartInput['closed']; folder: string; given: NodeJS.ProcessEnv; more: Record<string, string> | false;
}): Settings {
  const limits: Partial<ReturnType<typeof limitsOf>> = isBare ? limitsOf(start.folder) : {};
  // The folder stands here only to be seen in the list of processes, see `endLeftovers`.
  const paying = payingAs(given, { CLAUDE_CODE_TMPDIR: folder });
  return {
    ...paying, env: { ...paying.env, ...more },
    fastMode: options.fast && !start.credits, autoContinueAtUsageLimit: false, idleCompaction: false, askUserQuestionTimeout: 'never',
    ...(start.creditLines === false && { attribution: { commit: '', pr: '', sessionUrl: false } }),
    ...(start.serversOff?.length && { deniedMcpServers: start.serversOff.map((serverName) => ({ serverName })) }),
    ...(start.handsOff && { disableAllHooks: true, disableSkillShellExecution: true, autoMemoryEnabled: false }),
    // Its program itself reads a file that is named behind "@" in a message, unless that is closed to it.
    permissions: { ...limits, deny: [...(limits.deny ?? []), ...secretsOf(isClosedTo), ...(start.handsOff ? ['Read(//**)', 'Edit(//**)'] : [])] },
  } as Settings;
}

const outsideWords = 'This lies outside the fence of this chat, or is closed in it. Nothing was written. Do not work around it; what has to be done there, ask for.';

/** Looks at a call before any mode or rule decides. Null: it may go on its way. */
export function gateOf(start: StartInput, { options, isInFence, isClosedTo }: { options: AgentOptions; isInFence(): boolean; isClosedTo: NonNullable<StartInput['closed']> }) {
  return (tool: string, input: unknown) => {
    const deny = (permissionDecisionReason: string) => ({ hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'deny' as const, permissionDecisionReason } });
    const given = isFields(input) ? input : {};
    const act = actOf(tool, given);
    if (isInFence() && act.kind === 'change' && !act.files.every((file) => mayWrite(start.fence!, path.resolve(start.folder, file.path)))) return deny(outsideWords);
    if (wantsClosed(isClosedTo, act, { folder: start.folder, home: start.environment.HOME ?? os.homedir(), permission: options.permission })) return deny(closedWords);
    if (options.permission !== 'read' || changesNothing(tool, given, start.folder)) return null;
    return deny('This chat may only read. Nothing may be changed, and no command run that could change something.');
  };
}
