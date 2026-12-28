import type { AgentEvent } from '../../protocol/events.ts';
import type { Item, ItemOf } from '../../protocol/items.ts';
import { newId } from '../../protocol/ids.ts';
import { orderIn } from '../../protocol/orders.ts';
import type { Store } from '../store/open.ts';

/** Our order to write down what the next session needs. */
export const isHandOver = (row: Item | undefined): boolean => row?.kind === 'words' && row.body.from === 'app' && orderIn(row.body.text)?.key === 'handOver';

/**
 * The turn in which the old session wrote it down is over, within the transaction that says so: from here on the chat has no session, and its next
 * message begins one. What failed says nothing against that, for a session that is full can fail at just this. One that was stopped, or that a limit
 * keeps from working, stays.
 */
export function beginAfresh(store: Store, chatId: string, event: AgentEvent, at: number): void {
  if (event.type !== 'turn-over' || event.how === 'stopped' || event.error?.code === 'limit') return;
  const opener = store.openerOf(chatId);
  if (!opener || !isHandOver(store.rowsOf(chatId, [opener])[0])) return;
  // Something it began meanwhile hangs on the runner, and the old session with it: then no line may say that a new one begins.
  if (store.chats.get(chatId)!.background.length > 0) return;
  store.mark(chatId, { itemId: newId(), reason: 'fresh' }, at);
  // The runner that lives has the old session: it goes before the next turn begins.
  store.chats.change(chatId, { agentSession: null, resumeFrom: null, warmUntil: null, context: null, nativeGoal: null, runStale: true });
}

const beginsNew = (row: Item): boolean => row.kind === 'folded' && (row.body.reason === 'fresh' || row.body.reason === 'cleared');
const allRows = (store: Store, chatId: string) => store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 10_000).items;

/** The agent forgets the chat, once its runner has ended: the next one begins a session that is told of nothing above this line. */
export function clearChat(store: Store, chatId: string, at: number): void {
  const since = sinceFresh(allRows(store, chatId));
  // Asked for twice, or before anything was said.
  if (since.summary === null && !since.rows.some((row) => row.kind === 'words')) return;
  store.mark(chatId, { itemId: newId(), reason: 'cleared' }, at);
  store.chats.change(chatId, { agentSession: null, resumeFrom: null, warmUntil: null, context: null, nativeGoal: null });
}

/** Whether the session of now began before this row was written: a new one began at the last line of its kind, and never knew what stands above. */
export const isOfThisSession = (store: Store, chatId: string, itemId: string): boolean => {
  const rows = allRows(store, chatId);
  const line = rows.findLastIndex(beginsNew);
  return line < 0 || line < rows.findIndex((row) => row.itemId === itemId);
};

/** What a session that begins in the middle of a chat has to be told of it: from the last fresh start on, with what was written down for it. */
export function sinceFresh(rows: Item[]): { summary: string | null; rows: Item[] } {
  const at = rows.findLastIndex(beginsNew);
  const line = rows[at];
  if (line?.kind === 'folded' && line.body.reason === 'cleared') return { summary: null, rows: rows.slice(at + 1) };
  const opener = rows.slice(0, Math.max(at, 0)).findLastIndex(isHandOver);
  if (at < 0 || opener < 0) return { summary: null, rows: rows.filter((row) => !isHandOver(row)) };
  const told = rows.slice(opener, at).filter((row): row is ItemOf<'words'> => row.kind === 'words' && !row.parent && row.body.who === 'agent' && row.body.text.trim() !== '');
  if (told.length === 0) return { summary: null, rows: rows.filter((row) => !isHandOver(row)) };
  return { summary: told.map(({ body }) => body.text.trim()).join('\n\n'), rows: rows.slice(at + 1) };
}
