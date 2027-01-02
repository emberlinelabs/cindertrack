import type { Context, ContextPart } from '../../protocol/events.ts';
import type { ChatStats } from '../../protocol/stats.ts';

/** As many squares as a context is drawn with. */
export const squares = 200;

/**
 * What is in the context, the largest first; null: its agent does not say. What does not change from turn to turn is as the agent reckons it, and all the
 * rest of what is in there is the talk.
 */
export function madeOf({ used, parts }: Context): ContextPart[] | null {
  if (!parts) return null;
  const fixed = parts.filter(({ kind }) => kind !== 'messages');
  const talk = used - fixed.reduce((sum, { tokens }) => sum + tokens, 0);
  return [...fixed, ...(talk > 0 ? [{ kind: 'messages' as const, tokens: talk }] : [])].sort((a, b) => b.tokens - a.tokens);
}

export interface Slice {
  /** `start`: the first turn, with all that an agent brings. `kept`: what was left after compacting, with the turn behind it. `now`: what has come since the last turn that is over. */
  is: 'start' | 'kept' | 'turn' | 'now';
  turn: ChatStats['turns'][number] | null;
  tokens: number;
}

/** What each turn has added to what is in the context now, the oldest first. Empty: nobody noted it. */
export function byTurn({ chatId, turns, folds }: Pick<ChatStats, 'chatId' | 'turns' | 'folds'>, used: number): Slice[] {
  let slices: Slice[] = [];
  let full: number | null = null;
  let [fold, isFirst] = [0, true];
  const beginAnew = () => { slices = []; full = null; };
  for (const turn of turns) {
    if (turn.chatId !== chatId) continue;
    // Noted at its end: what was compacted in the middle of it is no part of that any more.
    const { context, at, to = at } = turn;
    for (; fold < folds.length && folds[fold]!.at <= (to ?? Infinity); fold++) { beginAnew(); isFirst = false; }
    if (context === undefined) continue;
    // It may drop what it read long ago by itself, and says nothing of that.
    if (full !== null && context < full) beginAnew();
    if (full === null) slices.push({ is: isFirst ? 'start' : 'kept', turn, tokens: context });
    else if (context > full) slices.push({ is: 'turn', turn, tokens: context - full });
    [full, isFirst] = [context, false];
  }
  if (fold < folds.length) { beginAnew(); isFirst = false; }
  if (full !== null && used < full) return [{ is: 'kept', turn: null, tokens: used }];
  if (used > (full ?? 0) && !isFirst) slices.push({ is: full === null ? 'kept' : 'now', turn: null, tokens: used - (full ?? 0) });
  return slices;
}

/** How many squares each of these has, of so many for all there is room for. */
export function squaresOf(tokens: number[], size: number, among = squares): number[] {
  const most = Math.min(among, Math.max(tokens.length, Math.round((tokens.reduce((sum, one) => sum + one, 0) / size) * among)));
  const found = tokens.map((one) => Math.max(1, Math.floor((one / size) * among)));
  // What is left over, or too much, is taken to or from the largest: there it is seen least.
  if (found.length > 0) found[found.indexOf(Math.max(...found))]! += most - found.reduce((sum, one) => sum + one, 0);
  return found;
}
