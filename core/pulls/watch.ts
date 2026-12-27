import type { Request } from '../../protocol/git.ts';
import type { PullRemark, PullWatch } from '../../protocol/pulls.ts';
import type { Clock } from '../chats/clock.ts';
import type { Store } from '../store/open.ts';

const minute = 60_000;
/** So often the agent of a chat is sent back before the person is asked to look themselves. */
export const mostRounds = 5;
/** GitHub is asked after so many minutes; longer and longer while nothing moves. */
const rests = [2, 2, 3, 5, 8, 13, 20, 30];
/** After this without anything new nobody waits any more. */
const patience = 24 * 60 * minute;
/** A commit may be there for a moment before its checks are. */
const forChecks = 10 * minute;

export type Watch = PullWatch & {
  /** The commit whose failing checks the agent was told of. */
  told: string | null;
  /** Remarks from then on are new. */
  since: number;
  /** What was seen last, when that came, and how often GitHub was asked since. */
  sight: string;
  movedAt: number;
  looks: number;
};
export type Sight = { request: Request; remarks: PullRemark[] };
export type End = 'green' | 'merged' | 'closed' | 'conflict' | 'rounds' | 'quiet' | 'unchecked';

export const beginWatch = (number: number, now: number): Watch => ({ number, left: mostRounds, told: null, since: now, sight: '', movedAt: now, looks: 0 });
export const restOf = ({ looks }: Watch): number => rests[Math.min(looks, rests.length - 1)]! * minute;

const newest = ({ said }: PullRemark) => Math.max(...said.map(({ at }) => at));

/**
 * What follows from a look at the request, while the agent is at rest. Remarks count from people of the project only: anybody can write on an open one, and this agent works
 * without the person before it.
 */
export function next(watch: Watch, { request, remarks }: Sight, now: number): { watch: Watch; end?: End; tell?: 'checks' | 'remarks'; remarks: PullRemark[] } {
  const { commit, state, checks, mergeable } = request;
  const sight = JSON.stringify([commit, state, mergeable, checks.map((one) => [one.name, one.state])]);
  const moved = sight !== watch.sight;
  const seen: Watch = { ...watch, sight, ...(moved ? { movedAt: now, looks: 0 } : { looks: watch.looks + 1 }) };
  const fresh = remarks.filter((remark) => newest(remark) > watch.since && remark.said.some(({ trusted, at }) => trusted && at > watch.since));
  const count = (which: string) => checks.filter((one) => one.state === which).length;
  const ends = (end: End) => ({ watch: seen, end, remarks: [] });

  if (state !== 'open') return ends(state);
  const what = count('failing') > 0 && count('running') === 0 && watch.told !== commit ? 'checks' : fresh.length > 0 ? 'remarks' : null;
  if (what) {
    if (watch.left === 0) return ends('rounds');
    const told = what === 'checks' ? { told: commit } : { since: Math.max(...fresh.map(newest)) };
    return { watch: { ...seen, ...told, left: watch.left - 1, movedAt: now, looks: 0 }, tell: what, remarks: fresh };
  }
  // GitHub runs no checks for one that cannot be merged.
  if (mergeable === false) return ends('conflict');
  if (checks.length > 0 && count('running') === 0 && count('failing') === 0) return ends('green');
  if (checks.length === 0 && now - seen.movedAt > forChecks) return ends('unchecked');
  if (now - seen.movedAt > patience) return ends('quiet');
  return { watch: seen, remarks: [] };
}

const keptAs = 'pull-watches';

export interface WatchPorts {
  store: Store;
  clock: Clock;
  /** Null: GitHub did not answer, or the chat's folder is gone. */
  look(chatId: string, number: number): Promise<Sight | null>;
  /** Gets all of it ready. What it gives back says it. */
  tell(chatId: string, what: 'checks' | 'remarks', sight: Sight): Promise<() => void>;
  /** It is over, and the person hears why. */
  ended(chatId: string, number: number, end: End): void;
}

/** Follows the pull requests of chats whose person asked for it, until their checks pass. All it goes by stands in the store, so that the next core goes on. */
export function watchOn({ store, clock, look, tell, ended }: WatchPorts) {
  const timers = new Map<string, () => void>();
  let isClosed = false;

  const all = () => (store.settings.get('all', keptAs) ?? {}) as Record<string, Watch>;
  function keep(chatId: string, watch: Watch | null): void {
    const { [chatId]: _, ...others } = all();
    store.settings.set('all', keptAs, watch ? { ...others, [chatId]: watch } : others);
  }
  /** The person may have ended it, or begun it anew, while GitHub was asked. */
  const isStill = (chatId: string, { movedAt }: Watch) => all()[chatId]?.movedAt === movedAt;
  function later(chatId: string, rest: number): void {
    timers.get(chatId)?.();
    if (!isClosed) timers.set(chatId, clock.at(clock.now() + rest, () => void turn(chatId)));
  }
  function end(chatId: string): void {
    timers.get(chatId)?.();
    timers.delete(chatId);
    keep(chatId, null);
  }

  /** Nobody is told anything while the agent works, is asked something, or was stopped. */
  function isAtRest(chatId: string): boolean {
    const [line] = store.chats.lines([chatId]);
    return line !== undefined && line.state !== 'working' && line.state !== 'asking' && line.background.length === 0 && line.queue.length === 0 && !store.outbox.awaitsTurn(chatId) && !store.outbox.isHeldByPerson(chatId);
  }

  async function turn(chatId: string): Promise<void> {
    timers.delete(chatId);
    const watch = all()[chatId];
    if (!watch || isClosed) return;
    const chat = store.chats.get(chatId);
    if (!chat || chat.archivedAt !== null) return end(chatId);
    if (!isAtRest(chatId)) return later(chatId, restOf({ ...watch, looks: 0 }));
    try {
      const sight = await look(chatId, watch.number);
      if (isClosed || !isStill(chatId, watch)) return;
      if (!isAtRest(chatId)) return later(chatId, restOf({ ...watch, looks: 0 }));
      if (!sight) {
        if (clock.now() - watch.movedAt > patience) return over(chatId, watch.number, 'quiet');
        keep(chatId, { ...watch, looks: watch.looks + 1 });
        return later(chatId, restOf({ ...watch, looks: watch.looks + 1 }));
      }
      const { watch: then, end: how, tell: what, remarks } = next(watch, sight, clock.now());
      if (how) return over(chatId, watch.number, how);
      const say = what && (await tell(chatId, what, { ...sight, remarks }));
      if (isClosed || !isStill(chatId, watch)) return;
      // In one: after a kill the agent is told neither twice nor never.
      store.inOne(() => {
        if (say) say();
        keep(chatId, then);
      });
      later(chatId, restOf(then));
    } catch (error) {
      if (isClosed || !isStill(chatId, watch)) return;
      console.error(`Pull request ${watch.number} of chat ${chatId} could not be followed. It is tried again:`, error);
      keep(chatId, { ...watch, looks: watch.looks + 1 });
      later(chatId, restOf({ ...watch, looks: watch.looks + 1 }));
    }
  }
  function over(chatId: string, number: number, how: End): void {
    end(chatId);
    ended(chatId, number, how);
  }

  return {
    of: (chatId: string): PullWatch | null => {
      const watch = all()[chatId];
      return watch ? { number: watch.number, left: watch.left } : null;
    },
    begin(chatId: string, number: number): void {
      keep(chatId, beginWatch(number, clock.now()));
      later(chatId, 0);
    },
    end,
    /** Takes up what the last core followed. */
    resume(): void {
      for (const [chatId, watch] of Object.entries(all())) later(chatId, Math.min(restOf(watch), minute));
    },
    close(): void {
      isClosed = true;
      for (const callOff of timers.values()) callOff();
    },
  };
}
