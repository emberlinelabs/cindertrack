import type { Outgoing } from '../../protocol/commands.ts';
import { newId } from '../../protocol/ids.ts';
import { order } from '../../protocol/orders.ts';
import { Refused } from '../goals/states.ts';
import { plain } from '../plain.ts';
import type { Store } from '../store/open.ts';
import type { Deed } from '../store/surfaces.ts';

/** What comes within this time after the last deed goes along with it, but nothing waits longer than `mostWait` for more. */
const settles = 1000;
const mostWait = 5000;
const mostValues = 20_000;
const mostWaiting = 200;

/** How a message gets to a chat. `steer` and `send` only write it down, in the transaction they are called in: from there on it is the chat's to care for. */
export interface ChatDoor {
  /** Whether its agent hears a message in the middle of a turn. */
  canSteer(chatId: string): Promise<boolean>;
  /** Into the turn that runs; as the next message when that is over by then. */
  steer(chatId: string, message: Outgoing): void;
  send(chatId: string, message: Outgoing): void;
}

/** What a waiting agent hears; `isOver`: the person ended it. Null: nothing was done in that time, or nobody waits any more. */
export type Heard = { text: string; isOver: boolean } | null;

export type Tells = ReturnType<typeof tellsOf>;

/** Brings what a person does on a surface to its agent, once: a row until the agent has it. */
export function tellsOf(ports: { store: Store; chats: ChatDoor; now(): number; look(surfaceId: string): { moves: string[]; labels: Map<string, string> } | null }) {
  const { store, chats, now } = ports;
  const settling = new Map<string, { since: number; timer: NodeJS.Timeout }>();
  const waiting = new Map<string, { resolve(heard: Heard): void }[]>();
  /** Surfaces whose agent is in a turn and cannot be spoken to. */
  const held = new Set<string>();
  let isClosed = false;

  /**
   * For each deed a line a person can read, and one with the names and values as the agent gave them, where they say more. Of a slider that is
   * moved only the last place counts, and what was pressed several times alike is counted.
   */
  function linesOf(surfaceId: string, deeds: Deed[]): string {
    const { moves, labels } = ports.look(surfaceId) ?? { moves: [], labels: new Map<string, string>() };
    const { version } = store.surfaces.get(surfaceId)!;
    const lines: { deed: Deed; times: number }[] = [];
    for (const deed of deeds) {
      const last = lines.at(-1);
      if (last?.deed.name === deed.name && moves.includes(deed.name)) last.deed = deed;
      else if (last?.deed.name === deed.name && JSON.stringify(last.deed.values) === JSON.stringify(deed.values)) last.times++;
      else lines.push({ deed, times: 1 });
    }
    return lines
      .map(({ deed, times }) => {
        const { name, values } = deed;
        const more = `${times > 1 ? ` ×${times}` : ''}${deed.version === version ? '' : ` (on version ${deed.version})`}`;
        const read = Object.entries(values).map(([key, value]) => `${labels.get(key) ?? key}: ${plain(asWords(value), 200)}`);
        const words = `${labels.get(name) ?? name}${read.length > 0 ? `: ${read.join('; ')}` : ''}${more}`;
        return words === name + more ? words : `${words}\n  ${name} ${JSON.stringify(values)}`;
      })
      .join('\n');
  }

  function messageOf(deeds: Deed[]): Outgoing {
    const { surfaceId } = deeds[0]!;
    const { title } = store.surfaces.get(surfaceId)!;
    // From the app: a page of the agent's own could tell something nobody did, so it must never pass for the person's word.
    return { id: newId(), text: order('surface', { title, id: surfaceId, more: linesOf(surfaceId, deeds) }), files: [], from: 'app' };
  }

  async function deliver(surfaceId: string): Promise<void> {
    clearTimeout(settling.get(surfaceId)?.timer);
    settling.delete(surfaceId);
    const isBusy = (chatId: string) => ['working', 'asking'].includes(store.chats.get(chatId)!.state);
    const steers = new Set<string>();
    for (const chatId of new Set(store.surfaces.deeds(surfaceId).map((deed) => deed.chatId))) if (isBusy(chatId) && (await chats.canSteer(chatId))) steers.add(chatId);
    if (isClosed) return;
    // Read again: meanwhile somebody may have waited for them.
    const deeds = store.surfaces.deeds(surfaceId);
    if (deeds.length === 0) return;
    const [waiter] = waiting.get(surfaceId) ?? [];
    if (waiter) return waiter.resolve({ text: take(surfaceId, deeds), isOver: false });
    for (const [chatId, some] of Map.groupBy(deeds, (deed) => deed.chatId)) {
      if (store.chats.get(chatId)!.archivedAt !== null || (isBusy(chatId) && !steers.has(chatId))) {
        held.add(surfaceId);
        continue;
      }
      store.inOne(() => {
        const message = messageOf(some);
        if (steers.has(chatId)) chats.steer(chatId, message);
        else chats.send(chatId, message);
        store.surfaces.endDeeds(some);
      });
    }
  }
  const quietly = (surfaceId: string) => void deliver(surfaceId).catch((error) => console.error(`What was done on surface ${surfaceId} could not be told:`, error));

  function take(surfaceId: string, deeds: Deed[]): string {
    const text = linesOf(surfaceId, deeds);
    store.surfaces.endDeeds(deeds);
    return text;
  }

  return {
    /** Something was pressed, chosen or sent. In the store when it returns. */
    add(deed: Pick<Deed, 'surfaceId' | 'chatId' | 'name' | 'values' | 'version'>): void {
      if (JSON.stringify(deed.values).length > mostValues) throw new Refused('surface-size', `At most ${mostValues} characters can be told at once.`);
      if (store.surfaces.deeds(deed.surfaceId).length >= mostWaiting) throw new Refused('surface-busy', 'Too much waits for the agent already. Wait until it has read that.');
      store.surfaces.addDeed(deed, now());
      const { surfaceId } = deed;
      if (held.has(surfaceId)) return;
      const before = settling.get(surfaceId);
      clearTimeout(before?.timer);
      const since = before?.since ?? now();
      const timer = setTimeout(quietly, Math.max(0, Math.min(settles, since + mostWait - now())), surfaceId);
      settling.set(surfaceId, { since, timer });
    },

    /** What was done and is not known yet, at once or as soon as something is. */
    wait(surfaceId: string, time: number, gone: AbortSignal): Promise<Heard> {
      const deeds = store.surfaces.deeds(surfaceId);
      if (deeds.length > 0 && !gone.aborted) {
        clearTimeout(settling.get(surfaceId)?.timer);
        settling.delete(surfaceId);
        held.delete(surfaceId);
        return Promise.resolve({ text: take(surfaceId, deeds), isOver: false });
      }
      return new Promise((resolve) => {
        const waiter = {
          resolve(heard: Heard) {
            clearTimeout(timer);
            gone.removeEventListener('abort', none);
            const left = (waiting.get(surfaceId) ?? []).filter((one) => one !== waiter);
            if (left.length > 0) waiting.set(surfaceId, left);
            else waiting.delete(surfaceId);
            resolve(heard);
          },
        };
        const none = () => waiter.resolve(null);
        const timer = setTimeout(none, time);
        gone.addEventListener('abort', none);
        waiting.set(surfaceId, [...(waiting.get(surfaceId) ?? []), waiter]);
        if (gone.aborted) none();
      });
    },

    /** The person put an end to what is waited for. False: nobody waits. */
    end(surfaceId: string, text: string): boolean {
      const all = [...(waiting.get(surfaceId) ?? [])];
      for (const { resolve } of all) resolve({ text, isOver: true });
      return all.length > 0;
    },

    /** After a turn ended or a chat came back: what was held goes now. */
    again(): void {
      for (const surfaceId of [...held]) {
        held.delete(surfaceId);
        quietly(surfaceId);
      }
    },

    /** After a start: what was done and not told. */
    begin(): void {
      for (const surfaceId of store.surfaces.withDeeds()) quietly(surfaceId);
    },
    close(): void {
      isClosed = true;
      for (const { timer } of settling.values()) clearTimeout(timer);
      for (const all of [...waiting.values()]) for (const { resolve } of all) resolve(null);
    },
  };
}

const asWords = (value: unknown): string => {
  if (Array.isArray(value) && value.every((one) => typeof one === 'string')) return value.join(', ');
  return typeof value === 'string' ? value : JSON.stringify(value);
};
