import { z } from 'zod';

import { meaningOf } from './items.ts';
import type { Rpc } from './rpc.ts';
import { trouble } from './server.ts';

const PageSchema = z.object({
  data: z.array(z.object({ id: z.string(), items: z.array(z.looseObject({ id: z.string(), clientId: z.string().nullish() })) })),
  nextCursor: z.string().nullish(),
});

/** Whether an item stands in the chat as a row of its own. */
function isShown(item: { id: string }): boolean {
  const meaning = meaningOf(item, () => null);
  return meaning.kind !== 'nothing' && !((meaning.kind === 'words' || meaning.kind === 'thought') && !meaning.text);
}

/** The turn that ends with this row. Codex keeps or drops whole turns, so any other row is no place to cut. */
export async function turnEndingWith(rpc: Rpc, threadId: string, rowId: string): Promise<string> {
  let cursor: string | null | undefined;
  do {
    const page = PageSchema.parse(await rpc.request('thread/turns/list', { threadId, itemsView: 'full', deferImages: true, limit: 50, ...(cursor && { cursor }) }));
    for (const { id, items } of page.data) {
      const at = items.findLastIndex((item) => item.id === rowId || item.clientId === rowId);
      if (at < 0) continue;
      if (items.slice(at + 1).some(isShown)) throw trouble('cannot-cut', 'Codex can go back only to the end of a turn');
      return id;
    }
    cursor = page.nextCursor;
  } while (cursor);
  throw trouble('cannot-cut', 'Codex does not know this place in the chat');
}
