import path from 'node:path';

import type { Closed } from '../protocol/commands.ts';

/** The own folders of chats and goals in a data folder: with a branch, and of those without a project. */
export const ownFolders = ['worktrees', 'loose'];
/** What in a data folder agents work with: their own folders, what was handed to them, and what the runner has written for them. */
const open = [...ownFolders, 'files', 'skills', 'commands', 'libraries', 'repositories', 'run/*/agent'];
const secrets = ['*.json', '*.key', '*.log', 'cindertrack*', 'credits/**', 'machines/**', 'agents/**', 'agent-files/**', 'shells/**', 'browser/**', 'run/*/*.json', 'run/*/*.jsonl', 'run/*/*.txt'];

/**
 * All else in it is closed to agents where their program lets us say so: `door.json` alone opens the whole app. An invited person's data lies in that
 * of the owner, of which their agents see nothing but their own part.
 */
export function closedIn(home: string, isGuest: boolean): Closed[] {
  const own = { folder: home, open, secrets };
  if (!isGuest) return [{ ...own, secrets: [...secrets, 'people/**'] }];
  const person = path.dirname(home);
  return [own, { folder: path.resolve(person, '../..'), open: [`people/${path.basename(person)}`], secrets }];
}
