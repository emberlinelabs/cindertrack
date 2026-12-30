import type { Abilities, About, Adapter } from '../contract.ts';
import { trouble, type Profile } from '../acp/profile.ts';
import { unknownYet } from '../acp/profiles/base.ts';
import { doesPut, type Card } from './card.ts';
import { findByCard, modelsByCard } from './find.ts';
import { screenByCard } from './screen.ts';
import { openByCard, usual, type Times } from './open.ts';

/** What the program can do follows from its card, so a card cannot promise what it does not say how to do. */
export function abilitiesOf(card: Card): Abilities {
  return {
    steer: false, resume: Boolean(card.goOn), branch: Boolean(card.branch), cutBack: false, images: doesPut(card, 'pictures'),
    // Each turn is a new process, so everything holds from the next one on.
    changeInChat: true, fold: false, nativeGoal: false,
    permissions: Object.keys(card.permissions) as Abilities['permissions'], asks: [], ownHelpers: card.helpers,
    skills: doesPut(card, 'skills-folder') ? 'per-chat' : 'as-text', tools: doesPut(card, 'servers-file') ? 'mcp' : 'command',
    signOut: card.signIn?.out ?? false,
    ...(card.speaks === 'text' && { seen: 'words' as const }), ...(card.speaks === 'terminal' && { seen: 'terminal' as const }),
  };
}

export function linesAdapter(card: Card, about: About, times: Times = usual): Adapter {
  const abilities = abilitiesOf(card);
  const profile: Profile = {
    ...unknownYet, id: about.id, label: card.label, home: '', commands: [], abilities, tools: card.tools,
    childOf: ({ parent }) => (typeof parent === 'string' ? parent : null),
  };
  return {
    ...about,
    abilities,
    find: (environment, isBrief) => findByCard(card, environment, isBrief),
    models: (environment) => modelsByCard(card, environment),
    async open(start, tell) {
      if (card.speaks === 'terminal') throw trouble('terminal-only', `${card.label} works only in a terminal.`);
      return openByCard(card, profile, abilities, start, tell, times);
    },
    ...(card.speaks === 'terminal' && { screen: (start, message) => screenByCard(card, start, message) }),
  };
}
