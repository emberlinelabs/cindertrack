import { useEffect, useState } from 'react';
import { UndoPlanSchema, type UndoPlan } from '../../protocol/talk.ts';
import { ask } from '../live/ask.ts';
import { Tick } from '../parts/checkbox.tsx';
import { Counts } from '../parts/counts.tsx';
import { t } from '../words/words.ts';
import './files-back.css';

/** How to go back: what the action `go-back` is told of the files. */
export interface Way {
  files: boolean;
  agreed?: { token: string; also: string[] };
}
export const keepFiles: Way = { files: false };

function wayOf(plan: UndoPlan, also: string[]): Way | null {
  if (plan.state === 'nothing') return keepFiles;
  if (plan.state !== 'list') return null;
  return plan.rows.some((row) => !row.ask || also.includes(row.path)) ? { files: true, agreed: { token: plan.token, also } } : keepFiles;
}

/**
 * What going back to before a message does to the files, seen before it is done. A file somebody else may have worked on is left alone until the
 * person ticks it. `onWay` hears undefined while it is looked at, and null where the files cannot go back. `before`: what was ticked before a reload; it
 * counts while the files are as they were. Without an `itemId`: what undoing the last going back does to them.
 */
export function FilesBack({ chatId, itemId, before, onWay }: { chatId: string; itemId?: string; before?: Way['agreed']; onWay(way: Way | null | undefined): void }) {
  const [plan, setPlan] = useState<UndoPlan | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [also, setAlso] = useState<string[]>([]);
  useEffect(() => {
    const gone = new AbortController();
    onWay(undefined);
    ask(UndoPlanSchema, `/api/chats/${chatId}/${itemId === undefined ? 'undone' : `undo/${encodeURIComponent(itemId)}`}`, { signal: gone.signal }).then(
      (found) => {
        if (gone.signal.aborted) return;
        const ticked = found.state === 'list' && found.token === before?.token ? before.also : [];
        setPlan(found);
        setAlso(ticked);
        onWay(wayOf(found, ticked));
      },
      (error: Error & { code?: string }) => {
        if (gone.signal.aborted) return;
        // It has gone back already, and only the answer was lost: asked again, the core says yes to that. What is new to it is refused without a plan.
        if (error.code === 'no-row') return (setPlan({ state: 'nothing', left: [] }), onWay({ files: true }));
        setTrouble(error.message);
        onWay(null);
      },
    );
    return () => gone.abort();
  }, [chatId, itemId]);

  if (trouble !== null) return <p className="files-back" role="alert">{t('chat.filesBack.failed', { why: trouble })}</p>;
  if (!plan) return <p className="files-back" role="status">{t('chat.filesBack.looking')}</p>;
  if (plan.state === 'none') return <p className="files-back" role="alert">{t(`chat.filesBack.none.${plan.why}`)}</p>;
  if (plan.state === 'refused') return <p className="files-back" role="alert">{t('chat.filesBack.refused', { files: plan.files.join(', ') })}</p>;
  const pick = (path: string, isPicked: boolean) => {
    const next = isPicked ? [...also, path] : also.filter((one) => one !== path);
    setAlso(next);
    onWay(wayOf(plan, next));
  };
  return (
    <div className="files-back">
      {plan.state === 'nothing' ? <p>{t('chat.filesBack.nothing')}</p> : (
        <ul>
          {plan.rows.map(({ path, does, added, removed, ask: why }) => {
            const line = <><bdi>{path}</bdi> <span>{t(`chat.filesBack.does.${does}`)}</span> <Counts added={added ?? 0} removed={removed ?? 0} /></>;
            return (
              <li key={path}>
                {why
                  ? <label><Tick checked={also.includes(path)} onChange={(event) => pick(path, event.target.checked)} />{line}<small>{t(`chat.filesBack.ask.${why}`)}</small></label>
                  : line}
              </li>
            );
          })}
        </ul>
      )}
      {plan.left.length > 0 && <p>{t('chat.filesBack.left', { files: plan.left.map(({ path }) => path).join(', ') })}</p>}
    </div>
  );
}
