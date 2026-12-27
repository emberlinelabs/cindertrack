import { once } from 'node:events';
import { createInterface } from 'node:readline';

import type { OutsideChat, OutsideEvent } from '../adapters/contract.ts';
import { adapterOf } from '../adapters/index.ts';
import { dayOf } from './rounds/clock.ts';
import type { SaidRow, UsedThen } from './store/outside-words.ts';

/**
 * A program of its own that reads the words, and what was used, out of the agents' own files, one chat after the other, as the core asks (`outside-words.ts`). A file may have
 * hundreds of megabytes: here it holds up nobody. It ends when the core does, or takes its hand away.
 */
export interface Order {
  adapter: string;
  chat: OutsideChat;
  /** Letters: of all it said, of one row. */
  most: { chat: number; words: number };
  /** Where the person's days begin and end, and from when on the turns are this chat's own. */
  zone: string;
  since: number;
}
export type Said = { rows: SaidRow[] } | { used: UsedThen[] } | { done: true } | { failed: string };

/** Letters that go over at once: what the core writes down in one go. */
const together = 20_000;

async function say(said: Said): Promise<void> {
  if (!process.stdout.write(`${JSON.stringify(said)}\n`)) await once(process.stdout, 'drain');
}

/** Adds up the turns that ended, as the rows of a chat would tell them (`store/fold.ts`, `store/stats.ts`). */
function usedIn({ zone, since }: Order) {
  const days = new Map<string, UsedThen>();
  let turn: (Omit<UsedThen, 'day' | 'turns' | 'time'> & { turnId: string; from: number }) | null = null;
  let model: string | null = null;
  return {
    take({ at, event }: OutsideEvent): void {
      if (event.type === 'identity') model = event.model ?? model;
      else if (event.type === 'turn-began') turn = { turnId: event.turnId, from: at, model: null, input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
      else if (event.type === 'used' && turn) {
        for (const name of ['input', 'cacheRead', 'cacheWritten', 'output'] as const) turn[name] += event[name];
        if (event.model && !event.aside) turn.model = event.model;
      } else if (event.type === 'turn-over' && turn?.turnId === event.turnId) {
        const { turnId, from, ...used } = turn;
        turn = null;
        if (from < since) return;
        const day = dayOf(at, zone);
        const key = `${day} ${used.model}`;
        const sum = days.get(key) ?? { day, model: used.model, turns: 0, time: 0, input: 0, cacheRead: 0, cacheWritten: 0, output: 0 };
        sum.turns += 1;
        sum.time += at - from;
        for (const name of ['input', 'cacheRead', 'cacheWritten', 'output'] as const) sum[name] += used[name];
        days.set(key, sum);
      }
    },
    /** A turn whose agent named no model had the one the chat has. */
    all: (): UsedThen[] => [...days.values()].map((one) => ({ ...one, model: one.model ?? model })),
  };
}

async function read(order: Order): Promise<void> {
  const { adapter: id, chat, most } = order;
  const adapter = await adapterOf(id);
  const used = usedIn(order);
  const kept = new Map<string, SaidRow>();
  /** Names of rows that are no words: where one bears the same, its row has another (`store/fold.ts`), and that is where the search leads to. */
  const others = new Set<string>();
  let letters = 0;
  for await (const one of adapter.readOutside!(chat, true)) {
    const { at, event } = one;
    used.take(one);
    if (event.type === 'turn-began') others.add(event.turnId);
    else if (event.type !== 'words' && 'itemId' in event && event.itemId) others.add(event.itemId);
    // What a helper said, what was thought and what tools gave are left out, as in the search of our own chats.
    if (event.type !== 'words' || event.parent) continue;
    const itemId = others.has(event.itemId) ? `words:${event.itemId}` : event.itemId;
    const known = kept.get(itemId);
    const text = (event.full ?? (known?.text ?? '') + (event.add ?? '')).slice(0, most.words);
    letters += text.length - (known?.text.length ?? 0);
    kept.set(itemId, { itemId, at: known?.at ?? at, who: event.who, text });
    for (const [oldest, row] of kept) {
      if (letters <= most.chat) break;
      kept.delete(oldest);
      letters -= row.text.length;
    }
  }
  let rows: SaidRow[] = [];
  let size = 0;
  for (const row of kept.values()) {
    if (!row.text.trim()) continue;
    rows.push(row);
    if ((size += row.text.length) < together) continue;
    await say({ rows });
    [rows, size] = [[], 0];
  }
  if (rows.length > 0) await say({ rows });
  await say({ used: used.all() });
  await say({ done: true });
}

process.stdout.on('error', () => process.exit(0));
for await (const line of createInterface(process.stdin)) {
  await read(JSON.parse(line) as Order).catch((error: Error) => say({ failed: error.message }));
}
