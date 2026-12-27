import { useEffect, useState } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import { PageSchema, type ChatLine } from '../../protocol/wire.ts';
import { openOf, type AskRow } from '../chat/asks.ts';
import { toCore } from '../live/key.ts';

export type Asked = Pick<ItemOf<'ask'>['body'], 'askId' | 'ask'>;

/** The last word on each chat, so that a line that scrolls back into view has it at once. */
const known = new Map<string, { at: string; since: number | null; asked: Promise<Asked | null>; now?: Asked | null }>();

/** The oldest question of the chat that is open. Read without watching the chat: that would mark it as seen. */
async function read(chatId: string): Promise<Asked | null> {
  const answer = await toCore(`/api/chats/${encodeURIComponent(chatId)}/items?limit=60`);
  if (!answer.ok) throw new Error(`Rows: ${answer.status}`);
  const { items } = PageSchema.parse(await answer.json());
  return openOf(items.filter((item): item is AskRow => item.kind === 'ask'))[0]?.body ?? null;
}

/** Null: the chat asks nothing, or nobody knows yet what. The line of a chat says only that it asks and since when. */
export function useAsked({ id, state, since, cursor }: ChatLine): Asked | null {
  const isAsking = state === 'asking';
  const at = `${since} ${cursor.epoch}:${cursor.seq}`;
  const [, draw] = useState({});

  useEffect(() => {
    if (!isAsking) {
      known.delete(id);
      return;
    }
    let isMeant = true;
    const before = known.get(id);
    // Something else went on in the chat: what is asked stays until the new answer is there, for somebody may be writing in it.
    if (before?.at !== at) known.set(id, { at, since, asked: read(id), now: before?.since === since ? before.now : undefined });
    const entry = known.get(id)!;
    entry.asked.then(
      (asked) => {
        entry.now = asked;
        if (isMeant) draw({});
      },
      // Asked for again with the next change, or when the line is drawn anew.
      () => known.get(id) === entry && known.delete(id),
    );
    return () => void (isMeant = false);
  }, [id, isAsking, at, since]);

  const entry = known.get(id);
  return isAsking && entry?.since === since ? (entry.now ?? null) : null;
}
