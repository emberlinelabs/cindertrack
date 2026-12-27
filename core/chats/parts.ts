import type { Item } from '../../protocol/items.ts';

/** One of the sessions a chat had, with its rows, oldest first; null: they cannot be shown. */
export interface Part {
  adapter: string;
  agentSession: string;
  rows: Item[] | null;
}

/** What is said where one part follows another. `before`: null at the beginning of the chat. */
export type Line = (what: { part: Part; before: Part | null }) => string;

interface Block { at: number; part: Part; rows: Item[] }

/** A turn with all that belongs to it, or what stands before the first one. */
function blocksOf(part: Part): Block[] {
  const blocks: Block[] = [];
  for (const row of part.rows ?? []) {
    if (row.kind === 'turn' || blocks.length === 0) blocks.push({ at: row.at, part, rows: [] });
    blocks.at(-1)!.rows.push(row);
  }
  return blocks;
}

/**
 * The rows of a chat that consists of several sessions: turn by turn in the order of time, with a line where another one goes on. An agent that
 * was away and came back has its turns before and after. A later session often begins with a copy of the one before: what is there is not told twice.
 * `of`: the agent the chat has now. The parts come oldest first; one that cannot be shown is named before the next.
 */
export function weave(parts: Part[], of: string, line: Line): Item[] {
  const waiting = parts.map(blocksOf);
  const known = new Set<string>();
  const rows: Item[] = [];
  const put = (row: Item) => {
    known.add(row.itemId);
    rows.push({ ...row, firstSeq: rows.length + 1, lastSeq: rows.length + 1 });
  };
  const say = (part: Part, before: Part | null, at: number) =>
    put({ itemId: `part/${rows.length}/${part.agentSession}`, firstSeq: 0, lastSeq: 0, at, turnId: null, parent: null, kind: 'said', body: { level: 'info', text: line({ part, before }) } });
  let last: Part | null = null;
  const lacking = new Set(parts.filter((part) => part.rows === null));

  for (;;) {
    const next = waiting.filter((blocks) => blocks.length > 0).reduce<Block[] | null>((a, b) => (a && a[0]!.at <= b[0]!.at ? a : b), null)?.shift();
    if (!next) break;
    const { part, at } = next;
    const fresh = next.rows.filter(({ itemId }) => !known.has(itemId));
    if (fresh.length < next.rows.length && next.rows[0]!.kind === 'turn' && known.has(next.rows[0]!.itemId)) continue;
    for (const gone of lacking) {
      if (parts.indexOf(gone) > parts.indexOf(part)) continue;
      say(gone, last, at);
      lacking.delete(gone);
    }
    if (last && last !== part) say(part, last, at);
    last = part;
    for (const row of fresh) put(row.kind === 'turn' && part.adapter !== of ? { ...row, body: { ...row.body, adapter: part.adapter } } : row);
  }
  for (const gone of lacking) say(gone, last, rows.at(-1)?.at ?? 0);
  return rows;
}
