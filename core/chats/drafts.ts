import { newId } from '../../protocol/ids.ts';
import type { Action, ChatLine, Topic } from '../../protocol/wire.ts';
import type { Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import type { Files } from './files.ts';
import { refuse } from './refuse.ts';

type Words = NonNullable<ChatLine['draft']>;
export interface DraftPorts {
  store: Store;
  files: Files;
  now(): number;
  news?(...topics: Topic[]): void;
}

const writtenBy = 'draft by';
/** When its words were written, which on a device without a line is before they came. With `Words.at`, for an older core changes the draft without this. */
const writtenAt = 'draft written';
const isEmpty = ({ text, files }: Pick<Words, 'text' | 'files'>) => text.trim() === '' && files.length === 0;
const nameOf = (file: string) => file.slice(file.lastIndexOf('/') + 1);
/** Nothing of `less` is lost where `more` stands. A file keeps its name in every folder of ours. */
const holds = (more: Pick<Words, 'text' | 'files'>, less: Pick<Words, 'text' | 'files'>) =>
  more.text.includes(less.text.trim()) && less.files.every(({ path }) => more.files.some((file) => nameOf(file.path) === nameOf(path)));

/**
 * What stands in the box of a chat, told by one of its pages. Two devices may have written without knowing of each other: then the newer words
 * stay in the box, and the others are put aside, where every device finds them.
 */
export function takeDraft({ store, files, now, news }: DraftPorts, { id, projectId }: Pick<Chat, 'id' | 'projectId'>, { text, files: given, over, by, age = 0 }: Extract<Action, { type: 'draft' }>): void {
  const there = store.drafts.get(id);
  // By this time a page names the draft it wrote over: no two have the same.
  const mine: Words = { text, files: files.take(id, given), at: Math.max(now(), (there?.at ?? 0) + 1) };
  const written = now() - age;
  const put = () => {
    store.drafts.set(id, mine);
    store.settings.set(id, writtenBy, by ?? null);
    store.settings.set(id, writtenAt, { of: mine.at, at: written });
  };
  // An older page does not say what it wrote over.
  if (by === undefined || there === null || there.at === over || store.settings.get(id, writtenBy) === by) return store.inOne(put);

  const its = store.settings.get(id, writtenAt) as { of: number; at: number } | null;
  const isOlder = isEmpty(mine) || written < (its?.of === there.at ? its.at : there.at);
  const [stays, goes] = isOlder ? [there, { ...mine, at: written }] : [mine, there];
  store.inOne(() => {
    // Told a second time, because the line broke, it is there already.
    if (![stays, ...store.asides.list(projectId)].some((one) => holds(one, goes))) {
      const asideId = newId();
      store.asides.add({ id: asideId, projectId, text: goes.text, files: files.take(asideId, goes.files), at: goes.at });
    }
    if (!isOlder) put();
  });
  news?.('asides');
  if (isOlder) refuse('older-draft', 'Newer words from another device stand in this chat. What was written here before them was put aside.');
}
