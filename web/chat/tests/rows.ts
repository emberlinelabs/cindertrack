import type { Act } from '../../../protocol/events.ts';
import type { Item, ItemOf } from '../../../protocol/items.ts';

export type ActState = ItemOf<'act'>['body']['state'];
export type Output = ItemOf<'act'>['body']['output'];
type More = Partial<Pick<Item, 'parent' | 'at' | 'itemId' | 'turnId'>>;

/** Rows of a made-up chat, in the order they are asked for. */
export function writer(from = 1_700_000_000_000) {
  let seq = 0;
  let turnId: string | null = null;
  const rows: Item[] = [];
  function put<K extends Item['kind']>(kind: K, body: ItemOf<K>['body'], more: More = {}): ItemOf<K> {
    seq++;
    const row = { itemId: `${kind}-${seq}`, firstSeq: seq, lastSeq: seq, at: from + seq * 1000, turnId, parent: null, kind, body, ...more } as ItemOf<K>;
    rows.push(row);
    return row;
  }
  return {
    rows,
    put,
    turn(body: Partial<ItemOf<'turn'>['body']> = {}) {
      turnId = `turn-${seq + 1}`;
      const took = 95_000;
      return put('turn', { woken: false, endedAt: body.how === 'running' ? null : from + seq * 1000 + took, how: 'done', used: { input: 0, cacheRead: 0, cacheWritten: 0, output: 0 }, ...body }, { itemId: turnId });
    },
    asks: (text: string, body: Partial<ItemOf<'words'>['body']> = {}) => put('words', { who: 'person', text, files: [], ...body }),
    says: (text: string, more?: More) => put('words', { who: 'agent', text, files: [] }, more),
    thinks: (text: string, more?: More) => put('thought', { text }, more),
    does: (act: Act, state: ActState = 'ok', output?: Output, more?: More) =>
      put('act', { act, state, endedAt: state === 'running' ? null : from + seq * 1000 + (act.kind === 'run' ? 12_400 : 2400), ...(output && { output }) }, more),
  };
}
