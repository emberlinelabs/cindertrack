import type { About } from '../contract.ts';
import { placesFrom } from '../places-from.ts';
import type { Card } from './card.ts';

/** `id`: that of a card the person has added differs from its name, so that none can stand in the place of another. */
export function aboutOf(card: Card, id = card.name): About {
  const { label, mark, install, signIn, untried, note } = card;
  return {
    id, label, install,
    ...(mark && { mark }), ...(signIn && { signIn: signIn.command }), ...(untried && { untried }), ...(note && { note }),
    places: placesFrom(id, label, card.places),
  };
}
