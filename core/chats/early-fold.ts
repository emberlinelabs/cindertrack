import type { Abilities } from '../../adapters/contract.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Clock } from './clock.ts';

const minute = 60_000;
/** The settings, for all projects: whether it is done, and from how many tokens on. */
export const foldEarly = 'fold-early';
export const foldFrom = 'fold-from';
export const firstFoldFrom = 700_000;

/** So long before the cache goes cold: the runner has to start, and the whole chat has to be read by then. Of a cache that lives for minutes it is the last fifth. */
const longestAhead = 4 * minute;
const shortestAhead = minute / 2;

/** What a summary has to hold so that the work can go on from it. English and on one line: it stands behind a command. */
export const keep = [
  'Keep all that is needed to go on without reading anything again:',
  'what the person asked for and decided, in their words, and what they do not want;',
  'what is done, with the paths of the files that were changed and why;',
  'what is open, what was tried and did not work, and the very next step;',
  'commands, names, numbers and errors that still matter, exactly as they are.',
].join(' ');

/** Whether this is about a turn in which nothing happened but our own folding. */
export function foldsOnly(store: Pick<Store, 'rowsOf'>, chatId: string, event: AgentEvent): boolean {
  if (event.type !== 'turn-began' && event.type !== 'turn-over') return false;
  const [turn] = store.rowsOf(chatId, [event.turnId]);
  return turn?.kind === 'turn' && turn.body.folds === true;
}

/** The order waited, for a core or a landing, until it saves nothing any more: then it is forgotten. */
export function dropLateFold({ inOne, outbox, chats }: Store, { id, warmUntil }: Chat, now: number): boolean {
  if ((warmUntil ?? 0) > now) return false;
  return inOne(() => {
    const isDropped = outbox.dropFold(id);
    chats.change(id, { foldsEarly: false });
    return isDropped;
  });
}

/** The runner is gone, or none could be begun. Where no order is left for the next one, nothing is being folded. True: something was. */
export function endFold({ outbox, chats }: Store, chatId: string): boolean {
  if (!chats.get(chatId)!.foldsEarly || outbox.toTell(chatId).some(({ command }) => command.type === 'fold')) return false;
  return chats.change(chatId, { foldsEarly: false });
}

export interface EarlyFoldPorts {
  store: Store;
  clock: Clock;
  abilitiesOf(adapter: string): Promise<Abilities>;
  /** The person pays for each token of it: that is not spent without their word. */
  isPaidByKey(chatId: string): boolean;
  isBusy(chatId: string): boolean;
}

/** When to fold it. The cache lives from the last thing the agent did, which is when the chat last changed. */
const timeOf = ({ warmUntil, changedAt }: Chat) => warmUntil! - Math.min(longestAhead, Math.max(shortestAhead, (warmUntil! - changedAt) / 5));

/**
 * Reading a long chat out of the cache costs a tenth; the first message after the cache went cold pays for all of it. So one that rests is folded
 * just before. It follows from what is written down alone: after a restart, or when the computer slept, whoever is still in time is folded.
 */
export function earlyFoldOn({ store, clock, abilitiesOf, isPaidByKey, isBusy }: EarlyFoldPorts) {
  let callOff = () => {};
  let alarmAt: number | null = null;
  let isClosed = false;

  const due = () => {
    if (store.settings.get('all', foldEarly) !== true) return [];
    const most = store.settings.get('all', foldFrom);
    return store.chats.warmAndLarge(clock.now(), typeof most === 'number' ? most : firstFoldFrom);
  };

  async function fold({ id, adapter }: Chat): Promise<void> {
    const can = await abilitiesOf(adapter).then((abilities) => abilities.fold, () => false);
    if (isClosed) return;
    store.inOne(() => {
      // Asked anew: somebody may have written meanwhile.
      const chat = due().find((one) => one.id === id);
      if (!chat || isBusy(id)) return;
      const isStopped = chat.limits?.some(({ blocked, resetsAt }) => blocked && (resetsAt === null || resetsAt > clock.now()));
      const goes = can && !isStopped && !isPaidByKey(id);
      store.chats.change(id, { foldedAfter: chat.lastMessage, ...(goes && { foldsEarly: true }) });
      if (goes) store.outbox.command(id, { type: 'fold', keep }, clock.now());
    });
  }

  function look(): void {
    if (isClosed) return;
    const all = due().map((chat) => ({ chat, at: timeOf(chat) }));
    for (const { chat } of all.filter(({ at }) => at <= clock.now())) fold(chat).catch((error) => console.error(`Chat ${chat.id} could not be folded before its cache went cold:`, error));
    const later = all.map(({ at }) => at).filter((at) => at > clock.now());
    const next = later.length > 0 ? Math.min(...later) : null;
    if (next === alarmAt) return;
    callOff();
    alarmAt = next;
    callOff = next === null ? () => {} : clock.at(next, () => {
      alarmAt = null;
      try {
        look();
      } catch (error) {
        // Nobody catches what a timer throws. The next change of a chat looks again.
        console.error('Whether a chat is to be folded could not be read:', error);
      }
    });
  }
  let deaf = () => {};
  return {
    begin(): void {
      look();
      deaf = store.onChange(({ chats }) => { if (chats.length > 0) look(); });
    },
    /** A setting may be another one. */
    look,
    close(): void {
      isClosed = true;
      deaf();
      callOff();
    },
  };
}
