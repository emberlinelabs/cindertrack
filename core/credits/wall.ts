import type { Credits } from '../../adapters/contract.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { costAtMost } from '../stats/prices.ts';
import type { Chat } from '../store/chats.ts';
import type { CreditRun } from '../store/credits.ts';
import type { Store } from '../store/open.ts';

/** Which money is counted: what this key has paid since then, up to `most`. */
export interface Purse {
  keyMark: string;
  since: number;
  most: number;
}
type Used = Extract<AgentEvent, { type: 'used' }>;
type Sizes = Pick<Credits, 'answer' | 'grows'>;

const none = { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
/** What a chat begins with, its orders and tools, while nobody has said how full it is. */
const unsaid = 40_000;

/** The most one request can cost: all of the talk written to the cache anew, with the most that can have come to it, and the longest answer. */
export const stepOf = ({ answer, grows }: Sizes, context: number | null, models: (string | null)[]): number =>
  Math.max(...models.map((model) => costAtMost({ ...none, cacheWritten: (context ?? unsaid) + grows, output: answer }, model)));

/**
 * The bound of the person, as a wall. A run begins only when the most it can come to is still free, and that much is kept for it until it has
 * ended: a share after which the agent ends its turn by itself, and one more step, for it hears what a step cost only when it is over. So the
 * bound holds with many chats at once, and also while no core is there. Everything here is written down in the step that brings it into the rows.
 */
export function wallOn({ store, now }: { store: Pick<Store, 'credits' | 'inOne'>; now(): number }) {
  const { credits: rows } = store;
  const ofPurse = (adapter: string, { keyMark, since }: Purse) => (run: CreditRun) => run.adapter === adapter && run.keyMark === keyMark && run.at >= since;

  function stand(adapter: string, purse: Purse) {
    const running = rows.running().filter(ofPurse(adapter, purse));
    const sum = (part: (run: CreditRun) => number) => running.reduce((all, run) => all + part(run), 0);
    const spent = rows.spent(adapter, purse.keyMark, purse.since) + sum((run) => run.spent);
    const held = sum((run) => Math.max(run.held - run.spent, run.step));
    return { running, spent, held, free: purse.most - spent - held };
  }

  /** No other step fits into what is kept for it. */
  const isFull = (run: CreditRun): boolean => run.spent >= run.held - run.step - 1e-9;

  return {
    stand,
    isFull,
    /** `wait`: until others have ended. Else how many dollars the agent may spend before it has to end its turn, or how much a step can cost and there is not. */
    take(chat: Chat, sizes: Sizes, purse: Purse): { budget: number } | { wait: true } | { least: number; free: number } {
      return store.inOne(() => {
        const step = stepOf(sizes, chat.context?.used ?? null, [chat.model ?? chat.options.model, chat.options.model ?? chat.model]);
        const { running, free } = stand(chat.adapter, purse);
        const least = step * 1.1;
        if (free < least) return running.length > 0 ? { wait: true } : { least: step, free };
        // Half of what is there, so that others can begin too; near the bound all of it, and then one goes after the other.
        const held = Math.min(free, Math.max(2 * step, free / 2));
        rows.begin({ id: newId(), chatId: chat.id, adapter: chat.adapter, keyMark: purse.keyMark, at: now(), model: chat.model ?? chat.options.model, held, step, spent: 0, told: true, capped: false, endedAt: null });
        return { budget: held - step };
      });
    },
    /** The agent has been asked for something: until it says what that cost, nobody knows. */
    asked: (run: CreditRun): boolean => rows.change(run.id, { told: false }),
    /**
     * A step is over, or the agent said what all of it has cost: the higher of the two counts. Its sum leaves out a request that was stopped before
     * the answer began, but what was sent may have to be paid: that counts at the most, for a talk as long as `context`.
     */
    count(run: CreditRun, event: Used, sizes: Sizes, context: number | null = null): CreditRun {
      const model = event.model ?? run.model;
      const isStep = event.input + event.cacheRead + event.cacheWritten + event.output > 0;
      const next: CreditRun = {
        ...run, model: event.aside ? run.model : model,
        spent: Math.max(run.spent + costAtMost(event, model), event.cost ?? 0) + (event.cut ? stepOf({ ...sizes, answer: 0 }, context, [model]) : 0),
        // How full the context is may be told by itself, after what the step has used.
        step: isStep || event.context ? Math.max(run.step, stepOf(sizes, event.context?.used ?? null, [model])) : run.step,
        told: event.cost !== undefined || (run.told && !isStep),
      };
      rows.change(run.id, next);
      return next;
    },
    /** `isRead`: all that it told has been read. What was not told counts as the most it can have been. */
    end(run: CreditRun, isRead: boolean): CreditRun {
      const spent = run.told ? run.spent : isRead ? run.spent + run.step : Math.max(run.held, run.spent + run.step);
      const next = { ...run, spent, endedAt: now() };
      rows.change(run.id, { spent, told: true, endedAt: next.endedAt });
      return next;
    },
    /** The bound has come down: those that began last give up what does not fit any more. */
    shrink(adapter: string, purse: Purse): CreditRun[] {
      let over = -stand(adapter, purse).free;
      return stand(adapter, purse).running.map((run) => {
        const less = Math.max(0, Math.min(over, run.held - run.spent - run.step));
        over -= less;
        if (less > 0) rows.change(run.id, { held: run.held - less });
        return { ...run, held: run.held - less };
      });
    },
  };
}
