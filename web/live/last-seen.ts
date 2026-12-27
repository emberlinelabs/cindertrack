import type { Cursor, Item } from '../../protocol/items.ts';
import type { ServerFrame, Stand } from '../../protocol/wire.ts';

/** What this page was told last, for the first drawing of the next one: before any line stands, or without one. */
export interface LastSeen {
  /** The sign-in it belongs to (`whose`). */
  of: string;
  at: number;
  stand: Stand | undefined;
  lists: Extract<ServerFrame, { type: 'lists' }>;
  /** The last rows of the chats that were open last. They are drawn and asked for anew: what must not lie here was taken out of them. */
  chats: { chatId: string; cursor: Cursor; items: Item[] }[];
  /** What the frame of the page cannot be drawn without, by its address. */
  answers: Record<string, unknown>;
  /** Of the build that wrote it: another one may read it otherwise. */
  by: string;
}

const most = { chats: 10, rows: 60, letters: 20_000, bytes: 5_000_000 };
const by = '1';
const [box, name] = ['seen', 'last'];

function opened(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const asked = indexedDB.open('cindertrack', 1);
    asked.onupgradeneeded = () => void asked.result.createObjectStore(box);
    asked.onsuccess = () => resolve(asked.result);
    asked.onerror = asked.onblocked = () => reject(asked.error);
  });
}
/** One transaction: all of it is there or nothing. */
async function within<T>(mode: IDBTransactionMode, work: (its: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await opened();
  try {
    return await new Promise<T>((resolve, reject) => {
      const all = db.transaction(box, mode);
      const asked = work(all.objectStore(box));
      all.oncomplete = () => resolve(asked.result);
      all.onabort = all.onerror = () => reject(all.error ?? asked.error);
    });
  } finally {
    db.close();
  }
}

/** Null: nothing, somebody else's, or nothing that comes in time. */
export async function readLastSeen(of: string, patience = 400): Promise<LastSeen | null> {
  if (of === '' || typeof indexedDB === 'undefined') return null;
  try {
    const found = await Promise.race([within('readonly', (its) => its.get(name) as IDBRequest<LastSeen | undefined>), new Promise<undefined>((resolve) => setTimeout(resolve, patience))]);
    if (!found || (found.of === of && found.by === by)) return found ?? null;
  } catch {
    // Forbidden, as in a private window.
    return null;
  }
  await forgetLastSeen();
  return null;
}

export const writeLastSeen = async (now: Omit<LastSeen, 'by'>): Promise<void> => void (await within('readwrite', (its) => its.put({ ...now, by }, name)).catch(() => {}));
export const forgetLastSeen = async (): Promise<void> => { if (typeof indexedDB !== 'undefined') await within('readwrite', (its) => its.delete(name)).catch(() => {}); };

/** Without outputs, contents of files and what somebody typed as an answer: those may hold a secret, and this lies on a phone. */
function plain(item: Item): Item {
  const cut = (text: string) => (text.length > most.letters ? `${text.slice(0, most.letters)}…` : text);
  switch (item.kind) {
    case 'words':
    case 'thought':
      return { ...item, body: { ...item.body, text: cut(item.body.text) } } as Item;
    case 'act': {
      const { output: _, act, ...body } = item.body;
      const bare = act.kind === 'change' ? { ...act, files: act.files.map(({ diff: __, ...file }) => file) } : act.kind === 'other' ? { ...act, input: {} } : act;
      return { ...item, body: { ...body, act: bare } };
    }
    case 'ask':
      return { ...item, body: { ...item.body, answer: null } };
    default:
      return item;
  }
}

/** The part of it that is kept: the chats opened last, as far as there is room. */
export function toKeep({ chats, ...rest }: Omit<LastSeen, 'by'>): Omit<LastSeen, 'by'> {
  let room = most.bytes - JSON.stringify(rest).length;
  const kept: LastSeen['chats'] = [];
  for (const { items, ...chat } of chats.slice(0, most.chats)) {
    const one = { ...chat, items: items.slice(-most.rows).map(plain) };
    if ((room -= JSON.stringify(one).length) < 0) break;
    kept.push(one);
  }
  return { ...rest, chats: kept };
}
