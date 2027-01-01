import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmdirSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';

import type { StartInput } from '../../protocol/commands.ts';
import { put } from '../put.ts';

/** What one of several accounts needs beside its folder (`../accounts.ts`). Read before the rest of this agent is loaded, so it brings nothing of it along. */

/** A sign-in to Anthropic's Console without a key lies in a folder of its own, for every `CLAUDE_CONFIG_DIR` the same one, and pays where the sign-in of an account has run out. So each has one below its own. */
const consoleOf = (folder: string) => path.join(folder, 'anthropic');
export const isAccount = ({ CLAUDE_CONFIG_DIR: folder, ANTHROPIC_CONFIG_DIR: beside }: NodeJS.ProcessEnv): boolean => Boolean(folder) && beside === consoleOf(folder!);

/** Each would be taken before the sign-in of the account, and the same one for all. */
const otherWays = [
  'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_REFRESH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR', 'ANTHROPIC_PROFILE', 'ANTHROPIC_IDENTITY_TOKEN', 'ANTHROPIC_IDENTITY_TOKEN_FILE', 'ANTHROPIC_FEDERATION_RULE_ID',
  'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY', 'CLAUDE_CODE_USE_MANTLE', 'CLAUDE_CODE_USE_ANTHROPIC_AWS', 'CLAUDE_CODE_USE_ANTHROPIC_GOOGLE_CLOUD',
];
const places = ['CLAUDE_CONFIG_DIR', 'ANTHROPIC_CONFIG_DIR', 'CLAUDE_CODE_PLUGIN_CACHE_DIR'];
/** The shared settings can hold all of these too, and beat the environment: this is told in a stronger place. */
export const heldFor = (given: NodeJS.ProcessEnv): Record<string, string> =>
  isAccount(given) ? Object.fromEntries([...places.map((name) => [name, given[name] ?? '']), ...otherWays.map((name) => [name, ''])]) : {};
/** Whether the shared settings say something of this, so that the sign-in has to be told too. */
export function isContested(given: NodeJS.ProcessEnv, keys: readonly string[]): boolean {
  try {
    const text = readFileSync(path.join(given.CLAUDE_CONFIG_DIR!, 'settings.json'), 'utf8');
    return [...places, ...otherWays, ...keys, 'apiKeyHelper'].some((name) => text.includes(`"${name}"`));
  } catch {
    return false;
  }
}

/** Where the person's own Claude lives. It stands only in the environment of another account. */
const ofPerson = 'CINDERTRACK_PERSONS_CLAUDE';

/** What the program is started with beside the folder. `own`: that of the person. */
export function furnish({ own, folder }: { own: string; folder: string }, given: NodeJS.ProcessEnv): { set: Record<string, string> } {
  carry(path.join(given.CLAUDE_CONFIG_DIR || (given.HOME ?? homedir()), '.claude.json'), folder);
  return {
    set: {
      [ofPerson]: own,
      ANTHROPIC_CONFIG_DIR: consoleOf(folder),
      // Not a link: what is installed is noted with its whole path, which would lead through this folder and be gone with it.
      CLAUDE_CODE_PLUGIN_CACHE_DIR: given.CLAUDE_CODE_PLUGIN_CACHE_DIR || path.join(own, 'plugins'),
      ...Object.fromEntries(otherWays.filter((name) => given[name]).map((name) => [name, ''])),
    },
  };
}

/** A chat with another account has no business with the person's own sign-in, which is a file wherever it does not lie in a keychain. Their own chats stay as they are given. */
export function withOwnClosed<Start extends Pick<StartInput, 'environment' | 'closed' | 'fence'>>(start: Start): Start {
  const own = start.environment[ofPerson];
  if (!own) return start;
  // The second holds a key of the Console, and lies beside the folder where that is the usual one.
  const files = [path.join(own, '.credentials.json'), path.join(own, '.claude.json'), path.join(path.dirname(own), '.claude.json')];
  return {
    ...start, closed: [...(start.closed ?? []), ...files.map((folder) => ({ folder, open: [], secrets: [''] }))],
    ...(start.fence && { fence: { ...start.fence, hidden: [...start.fence.hidden, ...files] } }),
  };
}

// ---- `.claude.json`: the person's tool servers and what they agreed to stand there beside the account, so it can be neither a link nor a copy

type Fields = Record<string, unknown>;
const isFields = (value: unknown): value is Fields => typeof value === 'object' && value !== null && !Array.isArray(value);
/** That the person was welcomed: else its own program asks for a colour first, and a chat beside it waits for good. */
const ofAll = ['hasCompletedOnboarding', 'lastOnboardingVersion', 'hasSeenAutoDefaultNotice', 'hasSeenAutoModeEntryWarning', 'bypassPermissionsModeAccepted', 'theme', 'editorMode', 'installMethod', 'autoUpdates', 'autoUpdatesProtectedForNative'];
const ofProject = ['hasTrustDialogAccepted', 'hasCompletedProjectOnboarding', 'hasClaudeMdExternalIncludesApproved', 'hasClaudeMdExternalIncludesWarningShown', 'allowedTools', 'disabledMcpServers', 'enabledMcpServers', 'disabledMcpjsonServers', 'enabledMcpjsonServers'];

function read(file: string): Fields | null {
  try {
    const value: unknown = JSON.parse(readFileSync(file, 'utf8'));
    return isFields(value) ? value : null;
  } catch {
    return null;
  }
}

/** Each thing that is shared, by where it stands. */
function sharedIn(state: Fields): Map<string, unknown> {
  const found = new Map<string, unknown>();
  const take = (at: string[], from: Fields, names: string[]) => {
    for (const name of names) if (from[name] !== undefined && !(Array.isArray(from[name]) && from[name].length === 0)) found.set(JSON.stringify([...at, name]), from[name]);
    if (isFields(from.mcpServers)) for (const [name, server] of Object.entries(from.mcpServers)) found.set(JSON.stringify([...at, 'mcpServers', name]), server);
  };
  take([], state, ofAll);
  if (isFields(state.projects)) for (const [project, its] of Object.entries(state.projects)) if (isFields(its)) take(['projects', project], its, ofProject);
  return found;
}

function set(state: Fields, at: string[], value: unknown): void {
  const last = at.pop()!;
  let into = state;
  for (const name of at) {
    if (!isFields(into[name])) into[name] = {};
    into = into[name] as Fields;
  }
  if (value === undefined) delete into[last];
  else into[last] = value;
}

/**
 * Takes over what the person has changed in theirs since the last time, and nothing else: what Claude or the person has written here stays. By prints, for a server may hold a key.
 * shortcut: a server added with this account stays with it, until somebody wants it to go back to the person's own file.
 */
function carry(from: string, folder: string): void {
  const theirs = read(from);
  if (!theirs) return;
  const [file, notes] = [path.join(folder, '.claude.json'), path.join(folder, 'carried.json')];
  const before = read(notes) ?? {};
  const now = sharedIn(theirs);
  const prints = Object.fromEntries([...now].map(([at, value]) => [at, createHash('sha256').update(JSON.stringify(value)).digest('base64url')]));
  const changed = [...new Set([...Object.keys(before), ...Object.keys(prints)])].filter((at) => before[at] !== prints[at]);
  if (changed.length === 0) return;
  const lock = `${file}.lock`;
  try {
    // Claude's own: it waits for it, and holds it while it writes.
    mkdirSync(lock);
  } catch {
    // The next start does it.
    return;
  }
  try {
    const its = existsSync(file) ? read(file) : {};
    if (!its) return;
    for (const at of changed) set(its, JSON.parse(at) as string[], now.get(at));
    put(file, `${JSON.stringify(its, null, 2)}\n`);
    put(notes, JSON.stringify(prints));
  } finally {
    rmdirSync(lock);
  }
}
