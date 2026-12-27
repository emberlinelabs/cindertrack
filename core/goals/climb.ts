import { createHash } from 'node:crypto';

import type { Goal, Proof } from '../../protocol/goals.ts';
import type { Book, GoalNow, Ports } from './book.ts';
import type { Caps } from './caps.ts';
import type { Ran } from './check-run.ts';
import { asProven, type Sight } from './sight.ts';

export type Climbed = NonNullable<Goal['efforts']>[number];
type Why = Exclude<Climbed['why'], 'begin'>;

/** What the core has seen of a goal, in a row of its settings. */
interface Seen {
  /** Facts that were counted, so that one told twice is one step. */
  ids: string[];
  /** The files with which a proof was red the last time; null: the last one was not. */
  red: string | null;
  /** So many readings in a row left faults. */
  faults: number;
  /** Its agent was told that it goes on at once with more effort, and has not been set going yet. */
  isDue: boolean;
}
const keptAs = 'climb';
const historyAs = 'efforts';
const nothing: Seen = { ids: [], red: null, faults: 0, isDue: false };
const mostKept = 50;
/** Steps that have a word of ours; any other says its own name. */
const names = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
/** So many readings with faults left are a fact. */
const twice = 2;

/**
 * "As much as it takes": a goal begins with the lowest useful effort, and goes up one step each time the core itself has seen that it was not enough.
 * Which steps there are stands with the chat (`AgentOptions.climbs`), where it stands in its `effort`. No agent and no model has a say in it.
 */
export function climbOn(ports: Ports, book: Book, caps: Pick<Caps, 'left'>) {
  const { store, now, say, change } = ports;
  const seenOf = (goalId: string): Seen => ({ ...nothing, ...(store.settings.get(goalId, keptAs) as Partial<Seen> | null) });
  const keep = (goalId: string, part: Partial<Seen>) => store.settings.set(goalId, keptAs, { ...seenOf(goalId), ...part });
  const history = (goalId: string) => (store.settings.get(goalId, historyAs) ?? []) as Climbed[];
  const note = (goalId: string, one: Climbed) => store.settings.set(goalId, historyAs, [...history(goalId), one].slice(-mostKept));

  /** Null: this chat does not climb, or somebody has set its effort. */
  function ladderOf(goal: GoalNow): { steps: string[]; at: number } | null {
    const { climbs, effort } = store.chats.get(goal.leadChatId)!.options;
    const at = climbs?.indexOf(effort ?? '') ?? -1;
    return climbs && at >= 0 ? { steps: climbs, at } : null;
  }

  /** The words of the step and the command to the agent are one with what is written down of it: neither stands alone after a kill. */
  function up(goal: GoalNow, why: Why, id: string): boolean {
    const { ids } = seenOf(goal.id);
    if (ids.includes(id)) return true;
    const ladder = ladderOf(goal);
    const next = ladder?.steps[ladder.at + 1];
    // At its cap a goal asks for more plan first; at the top everything is as without this.
    if (!change || next === undefined || caps.left(goal) <= 0) return false;
    store.inOne(() => {
      keep(goal.id, { ids: [...ids, id].slice(-mostKept), red: null, faults: 0 });
      note(goal.id, { effort: next, from: now(), why });
      change(goal.leadChatId, { effort: next, climbs: ladder!.steps });
      const words = book.say();
      const known = names.find((name) => name === next);
      say(goal.leadChatId, 'info', words(`goal.climbed.${why}`, { effort: known ? words(`goal.efforts.${known}`) : next }));
    });
    return true;
  }

  return {
    /** A new goal begins at the bottom again, unless another one of this chat is still open. */
    begin(goalId: string): void {
      const goal = book.get(goalId);
      const ladder = ladderOf(goal);
      if (!ladder) return;
      const isAlone = store.goals.openOf([goal.leadChatId]).every((other) => other.id === goalId || other.leadChatId !== goal.leadChatId);
      const effort = isAlone ? ladder.steps[0]! : ladder.steps[ladder.at]!;
      if (effort !== ladder.steps[ladder.at]) change?.(goal.leadChatId, { effort, climbs: ladder.steps });
      note(goalId, { effort, from: now(), why: 'begin' });
    },
    /** True: it went up, now or when this was told before, and whoever called does not ask the person. */
    fact: (goalId: string, { id, why }: { id: string; why: Why }): boolean => up(book.get(goalId), why, id),
    /** A proof the core has looked at itself, in the step that writes it down. `ran`: how the command ended; null: another chat has looked. */
    proved(goalId: string, proof: Pick<Proof, 'id' | 'kind' | 'ok' | 'old' | 'chatId'>, sight: Sight, ran: Pick<Ran, 'exitCode' | 'stopped'> | null): void {
      const goal = book.get(goalId);
      if (proof.old || goal.endedAt !== null || !ladderOf(goal)) return;
      if (proof.kind === 'read' || proof.kind === 'tried') {
        const faults = proof.ok ? 0 : seenOf(goalId).faults + 1;
        keep(goalId, { faults });
        if (faults >= twice) up(goal, 'faults', `proof:${proof.id}`);
        return;
      }
      // What a helper tries is not the maker's work, and no effort helps where the command is not there, was cut off or took too long.
      if (!ran || proof.chatId !== goal.leadChatId || ran.stopped !== null || ran.exitCode === null || ran.exitCode === 126 || ran.exitCode === 127) return;
      if (proof.ok) return keep(goalId, { red: null });
      const files = createHash('sha256').update(JSON.stringify(asProven(sight).ids)).digest('hex');
      const { red } = seenOf(goalId);
      // Red again with the same files is a broken command, not a hard task.
      if (red === null) keep(goalId, { red: files });
      else if (red !== files && up(goal, 'red', `proof:${proof.id}`)) keep(goalId, { isDue: true });
    },
    /** Its agent goes on by itself once its turn is over: it was told so. */
    setDue: (goalId: string): void => keep(goalId, { isDue: true }),
    isDue: (goalId: string): boolean => seenOf(goalId).isDue,
    /** True once: whoever asks sets it going. */
    takeDue(goalId: string): boolean {
      const { isDue } = seenOf(goalId);
      if (isDue) keep(goalId, { isDue: false });
      return isDue;
    },
    efforts: history,
  };
}
export type Climb = ReturnType<typeof climbOn>;
