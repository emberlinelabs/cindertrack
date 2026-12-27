import { mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import { idOfOwnCard } from '../../adapters/index.ts';
import { readCard, type Card } from '../../adapters/lines/card.ts';
import { writePrivate } from '../private-file.ts';

/** The agents a person has added by a card, a file for each in the data folder. Read once: only this core writes there while it runs. */
export function ownCardsIn(home: string) {
  const folder = path.join(home, 'agents');
  const fileOf = (name: string) => path.join(folder, `${name}.json`);
  const cards = new Map<string, Card>();
  let files: string[] = [];
  try {
    files = readdirSync(folder).filter((file) => file.endsWith('.json')).sort();
  } catch { /* none yet */ }
  for (const file of files) {
    try {
      const card = readCard(JSON.parse(readFileSync(path.join(folder, file), 'utf8')));
      if (file === `${card.name}.json`) cards.set(card.name, card);
      else console.error(`The card ${path.join(folder, file)} is left out: it has to be named ${card.name}.json`);
    } catch (error) {
      // The others are not to go with it.
      console.error(`The card ${path.join(folder, file)} is left out: ${(error as Error).message}`);
    }
  }

  return {
    list: (): Card[] => [...cards.values()],
    /** By the id of the agent. */
    of: (id: string): Card | undefined => [...cards.values()].find(({ name }) => id === idOfOwnCard(name)),
    /** `given` is written as it came, so that a newer version reads what the person wrote and not what this one made of it. */
    keep(card: Card, given: Record<string, unknown>): void {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      writePrivate(fileOf(card.name), given);
      cards.set(card.name, card);
    },
    /** False: there is none. */
    remove(name: string): boolean {
      if (!cards.delete(name)) return false;
      rmSync(fileOf(name), { force: true });
      return true;
    },
  };
}
export type OwnCards = ReturnType<typeof ownCardsIn>;
