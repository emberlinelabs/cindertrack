import type { Profile } from '../acp/profile.ts';
import { unknownYet } from '../acp/profiles/base.ts';
import type { About } from '../contract.ts';
import type { Card } from './card.ts';
import { foreignKeys } from './environment.ts';

/** The first way: an agent that speaks the protocol. Its card only says how it is started, and what its modes are called. */
export function profileOf(card: Card, about: About): Profile {
  const words = card.begin.filter((part) => typeof part === 'string');
  const modes = Object.entries(card.permissions).flatMap(([permission, [mode]]) => (mode === undefined ? [] : [[permission, mode]]));
  return {
    ...unknownYet, ...about,
    home: card.install.address ?? '',
    commands: card.program.map((program) => [program, ...words] as const),
    abilities: { ...unknownYet.abilities, permissions: Object.keys(card.permissions) as Profile['abilities']['permissions'], ownHelpers: card.helpers, signOut: card.signIn?.out ?? false },
    modes: Object.fromEntries(modes),
    tools: card.tools,
    start: ({ environment }) => ({ environment: { ...Object.fromEntries(foreignKeys(card, environment).map((name) => [name, undefined])), ...card.environment } }),
  };
}
