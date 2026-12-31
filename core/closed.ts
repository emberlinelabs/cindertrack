import path from 'node:path';

import type { Closed } from '../protocol/commands.ts';

/** The own folders of chats and goals in a data folder: with a branch, and of those without a project. */
export const ownFolders = ['worktrees', 'loose'];
/** All folders of chats: beside those they work in `files`, with what was handed to each, and where its agent saves what it wants to show. */
const ofChats = [...ownFolders, 'files'];
/** Where an agent stands whose project lies on another computer: an empty folder for each. */
export const farFolders = 'far';
/** What in a data folder agents work with: the folders of chats, skills, and what the runner has written for them. */
const open = [...ofChats, farFolders, 'skills', 'commands', 'libraries', 'repositories', 'run/*/agent'];
const secrets = ['*.json', '*.key', '*.log', 'cindertrack*', 'credits/**', 'machines/**', 'agents/**', 'accounts/**', 'agent-files/**', 'shells/**', 'browser/**', 'run/*/*.json', 'run/*/*.jsonl', 'run/*/*.txt'];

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

/**
 * The one answer to what of our data a person may be shown: what lies in the folder of a chat, which this gives. Null: all else, closed or not
 * ours. Nor what the runner keeps for an agent, though agents name files there: the token of our tools lies beside them. Both places without a link.
 */
export function chatFolderIn(data: string, real: string): string | null {
  const [kind = '', name] = path.relative(data, real).split(path.sep);
  return name && ofChats.includes(kind) ? path.join(data, kind, name) : null;
}
