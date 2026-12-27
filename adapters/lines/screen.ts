import { randomUUID } from 'node:crypto';
import { statSync } from 'node:fs';

import type { Outgoing, StartInput } from '../../protocol/commands.ts';
import { trouble } from '../acp/profile.ts';
import type { Screen } from '../contract.ts';
import { doesPut, type Card } from './card.ts';
import { environmentOf } from './environment.ts';
import { programOf } from './find.ts';
import { wordsFor } from './words.ts';

/** Stands for a chat with no id of its own: the program goes on with the last one of the folder. */
const theLast = 'last';

/** How a program that has only a screen is started. */
export function screenByCard(card: Card, start: StartInput, message: Outgoing): Screen {
  const { label } = card;
  if (!statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  const permission = card.permissions[start.options.permission];
  if (!permission) throw trouble('no-permission', `${label} has nothing for the chosen permission.`);
  const environment = environmentOf(card, start.environment);
  const program = programOf(card, environment);
  if (!program) throw trouble('not-installed', `${label} is not installed. ${card.install.command ?? card.install.address ?? ''}`.trim());

  const { resume } = start;
  if (resume?.asNew && !card.branch) throw trouble('cannot-branch', `${label} cannot make a branch of a chat.`);
  const parts = resume ? (resume.asNew ? card.branch! : card.goOn!) : card.begin;
  const session = resume?.agentSession ?? (card.session === 'ours' ? randomUUID() : null);
  const text = [resume ? null : start.preface, start.told, message.text, ...message.files.map((file) => file.path)].filter(Boolean).join('\n\n');
  const words = wordsFor(parts, {
    permission, message: text, session, model: start.options.model, effort: start.options.effort, folder: start.folder, 'more-folders': start.moreFolders,
  });
  return {
    program, words,
    environment: Object.fromEntries(Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    // A branch gets an id nobody tells us.
    agentSession: resume?.asNew ? null : (session ?? (card.goOn ? theLast : null)),
    tookMessage: doesPut({ begin: parts }, 'message'),
  };
}
