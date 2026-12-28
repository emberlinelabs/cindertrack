import { useEffect, useState } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import { replyIn } from '../../protocol/reply.ts';
import { useKept } from '../frame/kept.ts';
import { useChatRows } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Switch } from '../parts/switch.tsx';
import { moment, t } from '../words/words.ts';
import { boxHere } from './box-here.ts';
import { draftOf, goalOf, isMore, putAhead, writeDraft, type Draft } from './draft.ts';
import { FilesBack, keepFiles, type Way } from './files-back.tsx';

/** An earlier message that stands in the box to be changed. */
interface Changing {
  itemId: string;
  at: number;
  /** The message as it was. */
  was?: Draft;
  /** What stood in the box: it comes back afterwards. */
  before: Draft;
  /** The files go back too, and what of them was agreed to. */
  files?: boolean;
  agreed?: Way['agreed'];
}

const storedAs = 'cindertrack.changing.';
function read(chatId: string): Changing | null {
  try {
    return JSON.parse(localStorage.getItem(storedAs + chatId) ?? 'null');
  } catch {
    return null;
  }
}

/** Kept in this browser like the draft itself: without it a reload would send the changed words as a new message at the end. */
function useStored(chatId: string): [Changing | null, (next: Changing | null) => void] {
  const [first] = useState(() => read(chatId));
  const [changing, keep] = useKept<Changing | null>(`changing:${chatId}`, first);
  return [changing, (next) => {
    keep(next);
    try {
      if (next) localStorage.setItem(storedAs + chatId, JSON.stringify(next));
      else localStorage.removeItem(storedAs + chatId);
    } catch {
      // Then it lives as long as the page.
    }
  }];
}

export function useChanging(chatId: string) {
  const [changing, keep] = useStored(chatId);
  return {
    changing,
    keepFiles(files: boolean, agreed?: Way['agreed']): void {
      if (changing) keep({ ...changing, files, ...(agreed && { agreed }) });
    },
    begin({ itemId, at, body }: ItemOf<'words'>): void {
      const its = replyIn(body.text);
      const was: Draft = { text: its?.words ?? body.text, files: body.files, ...(its && { reply: its.reply }) };
      const draft = draftOf(chatId);
      const now: Draft = { text: draft.text, files: draft.files, ...goalOf(draft) };
      const isUntouched = changing && JSON.stringify(now) === JSON.stringify(changing.was);
      // What was written for another one meanwhile waits with what stood in the box.
      const before = !changing ? now : isUntouched ? changing.before : { ...goalOf(isMore(changing.before) ? changing.before : now), text: [changing.before.text, now.text].filter(Boolean).join('\n\n'), files: [...changing.before.files, ...now.files] };
      keep({ itemId, at, was, before });
      writeDraft(chatId, () => was);
      // The menu gives the focus back to its button first.
      requestAnimationFrame(() => boxHere()?.focus());
    },
    /** What stood in the box comes back into it. After sending, ahead of what was typed meanwhile. */
    end(isSent = false): void {
      if (changing && isSent) putAhead(chatId, changing.before);
      else if (changing) writeDraft(chatId, () => changing.before);
      keep(null);
    },
  };
}

/** Over the words in the box: which message they change, and what goes when they are sent. */
export function ChangingNote({ chatId, changing, tries, onWay, onEnd }: { chatId: string; changing: Changing; /** So often it was refused: then the files are looked at again. */ tries: number; onWay(way: Way | null | undefined): void; onEnd(): void }) {
  const { rows } = useChatRows(chatId);
  const { keepFiles: keepChoice } = useChanging(chatId);
  const withFiles = changing.files ?? false;
  useEffect(() => { if (!withFiles) onWay(keepFiles); }, [withFiles]);
  const time = moment(changing.at);
  const from = rows.findIndex(({ itemId }) => itemId === changing.itemId);
  const count = from < 0 ? 0 : rows.slice(from + 1).filter((row) => row.kind === 'words' && row.body.who === 'person' && row.body.from !== 'app').length;
  return (
    <div className="blocked changing" role="group" aria-label={t('chat.change.name')}>
      <p>{count > 0 ? t('chat.change.losesMore', { time, count }) : t('chat.change.loses', { time })}</p>
      <Button kind="bare" label={t('chat.change.not')} onPress={onEnd} />
      <Switch label={t('chat.change.files')} on={withFiles} onChange={(is) => keepChoice(is)} />
      {withFiles && <FilesBack key={tries} chatId={chatId} itemId={changing.itemId} before={changing.agreed} onWay={(way) => { onWay(way); if (way?.agreed) keepChoice(true, way.agreed); }} />}
    </div>
  );
}
