import { useSyncExternalStore } from 'react';
import { Refused } from '../live/connection.ts';
import { t, type WordKey } from '../words/words.ts';

/** Something that was done at once and can be taken back for a while, or could not be done. */
export interface Note {
  id: number;
  text: string;
  /** Of one kind they are told together: "3 chats archived". */
  kind?: string;
  count: number;
  back?: () => Promise<void>;
  /** Something to look at, in place of a way back. */
  offer?: { label: string; go(): void };
  /** The chats it is about, as long as they are there. */
  of?: string[];
}

const listeners = new Set<() => void>();
let notes: Note[] = [];
let last = 0;

function become(next: Note[]): void {
  notes = next;
  for (const listener of listeners) listener();
}
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** The newest one is shown; the one before it comes back when that is over. */
export const useNote = (): Note | undefined => useSyncExternalStore(subscribe, () => notes.at(-1));
/** How many more wait behind it. */
export const useNotesBehind = (): number => useSyncExternalStore(subscribe, () => Math.max(0, notes.length - 1));
export const lastNote = (): Note | undefined => notes.at(-1);
export const drop = (id: number): void => become(notes.filter((note) => note.id !== id));
export const dropAll = (): void => become([]);
/** These chats are gone for good. A note that is about others too stays. */
export const dropOf = (chatIds: string[]): void =>
  become(notes.map((note) => (note.of ? { ...note, of: note.of.filter((id) => !chatIds.includes(id)) } : note)).filter(({ of }) => of?.length !== 0));

/** `text` is given how many there are by now. */
export function tell(text: (count: number) => string, back?: () => Promise<void>, kind?: string, of?: string[]): void {
  const before = notes.at(-1);
  const joins = kind !== undefined && before?.kind === kind;
  const count = joins ? before.count + 1 : 1;
  const both = joins && before.back && back ? async () => void (await Promise.all([before.back!(), back()])) : back;
  // One that only told something does not come back.
  become([...(joins ? notes.slice(0, -1) : notes).filter((note) => note.back), { id: ++last, text: text(count), count, ...(kind !== undefined && { kind }), ...(both && { back: both }), ...(of && { of: [...(joins ? (before.of ?? []) : []), ...of] }) }]);
}

/** Something that is there to be seen, and did not come up by itself. */
export const offer = (text: string, label: string, to: () => void): void =>
  become([...notes.filter((note) => note.back), { id: ++last, text, count: 1, offer: { label, go: to } }]);

const refusals: Record<string, WordKey> = { busy: 'list.refused.busy', 'answer-first': 'list.refused.answerFirst', away: 'list.refused.away' };
/** In the person's language where we know the reason, else in the words of the core. */
export const failed = (error: unknown): string => {
  const known = error instanceof Refused ? refusals[error.code] : undefined;
  return known ? t(known) : t('list.notDone', { reason: error instanceof Error ? error.message : String(error) });
};
/** For an act nobody else speaks for: without this its refusal would look like a yes. */
export const tellFailed = (error: unknown): void => tell(() => failed(error));

/** `reason`: what to say when it fails. The others stay, so that they can still be taken back. */
export async function takeBack({ id, back }: Note, reason: (error: unknown) => string): Promise<void> {
  drop(id);
  try {
    await back?.();
  } catch (error) {
    tell(() => reason(error));
  }
}
