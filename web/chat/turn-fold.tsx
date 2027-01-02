import { ChevronRight, CircleSlash, Clock3, FoldVertical, X, type LucideIcon } from 'lucide-react';
import { memo, useState, type ReactNode } from 'react';
import type { ItemOf } from '../../protocol/items.ts';
import { keep } from '../frame/kept.ts';
import { Own, useOwn } from '../frame/own.tsx';
import { addressOf } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import { Counts } from '../parts/counts.tsx';
import { FileSign } from '../parts/file-sign.tsx';
import { Fold } from '../parts/fold.tsx';
import { moment, said, t, took } from '../words/words.ts';
import { wrongLine } from './act-words.ts';
import { useChatPlace } from './chat-place.tsx';
import { DiffView } from './diff-view.tsx';
import type { Entry } from './entries.ts';
import { linesOf } from './files.ts';
import { folderOf, nameOf } from './links.ts';
import { Prose } from './markdown.tsx';
import './turn-fold.css';

const heads = { done: 'chat.worked', stopped: 'chat.stopped', failed: 'chat.failed', lost: 'chat.lost' } as const;

/** The one line a finished turn's work stands behind: how long, and what is still wrong. What changed and when it was over stand under the answer. */
export const TurnFold = memo(function TurnFold({ entry, onOpen }: { entry: Extract<Entry, { kind: 'fold' }>; onOpen(): void }) {
  const { fold, isOpen, turn } = entry;
  useOwn('TurnSum');
  return (
    <div className="turn-fold">
      <Fold
        open={isOpen}
        onOpen={onOpen}
        name={
          <>
            {t(heads[fold.how], { time: took(fold.took) })}
            {fold.failed.slice(0, 2).map((row) => {
              const { before, what, after } = wrongLine(row);
              return <span key={row.itemId} className="wrong"> {before}<bdi>{what}</bdi>{after}</span>;
            })}
          </>
        }
      />
      {isOpen && <Own is="TurnSum" turn={turn} time={fold.took} />}
    </div>
  );
});

/** Where in the project it lies; nothing for a file at its top. Of a long way outside the project its end, which tells one from another. */
function folderNear(path: string, folder: string | undefined): string {
  const near = folderOf(path, folder);
  const parts = near.split('/');
  return /^[/~]/.test(near) && parts.length > 3 ? `…/${parts.slice(-2).join('/')}` : near;
}

/** The files a finished turn has changed, with their sum; pressed, one shows what changed in it. A single one is its own head. */
export const TurnFiles = memo(function TurnFiles({ entry }: { entry: Extract<Entry, { kind: 'files' }> }) {
  const { files, row } = entry.turn!;
  const { chatId, changesAt, folder } = useChatPlace();
  const [open, setOpen] = useState<string | null>(null);
  const [isAll, setAll] = useState(false);
  const seen = isAll ? files : files.slice(0, 6);
  const one = files.find(({ path }) => path === open);
  const sum = linesOf(files);
  const others = row?.body.others ?? 0;
  const inFolder = others > 0 && <a className="others" href={chatId ? addressOf({ view: 'changes', chatId }) : undefined} onClick={() => keep(`changes scope ${chatId}`, { is: 'folder' })}><span>{t('change.others', { count: others })}</span><ChevronRight className="small" aria-hidden /></a>;
  if (files.length === 0) return <div className="turn-files">{inFolder}</div>;
  return (
    <div className="turn-files">
      {files.length > 1 && (
        <header>
          <b>{t('goal.filesCount', { count: files.length })}</b>
          {sum && <Counts added={sum.added} removed={sum.removed} />}
          <a href={changesAt(files[0]!.path)}>{t('chat.changes')}</a>
        </header>
      )}
      <p>
        {seen.map(({ path, how, added, removed, diffs }) => {
          const line = <><FileSign path={path} /><bdi>{nameOf(path)}</bdi><small><bdi>{folderNear(path, folder)}</bdi></small>{added !== null && removed !== null && <Counts added={added} removed={removed} />}<ChevronRight className="small" /></>;
          // A command does not say what it changed in a file: that stands with the changes.
          return diffs.length === 0 && changesAt(path) ? <a key={path} href={changesAt(path)} data-how={how} title={path}>{line}</a>
            : <button key={path} type="button" aria-expanded={path === open} data-how={how} title={path} onClick={() => setOpen(path === open ? null : path)}>{line}</button>;
        })}
        {files.length > seen.length && <button type="button" className="more" onClick={() => setAll(true)}>{t('chat.moreFiles', { count: files.length - seen.length })}</button>}
      </p>
      {one && (
        <div className="one">
          <p className="act-file">
            <a href={changesAt(one.path)}>{files.length > 1 && <bdi>{nameOf(one.path)}</bdi>}<span>{t('chat.changes')}</span></a>
            {files.length > 1 && one.added !== null && one.removed !== null && <Counts added={one.added} removed={one.removed} />}
          </p>
          {one.diffs.map((diff, index) => <DiffView key={index} path={one.path} diff={diff} />)}
        </div>
      )}
      {inFolder}
    </div>
  );
});

/** How a turn ended that did not end well, in the system's own words, and why. `isLast`: nothing came after it, so it says how to go on. */
export function Ended({ row, isLast }: { row: ItemOf<'turn'>; isLast: boolean }) {
  const place = useChatPlace();
  const { how, error, endedAt } = row.body;
  const agent = useNames()({ adapter: row.body.adapter ?? place.adapter, model: null });
  const isLimit = error?.code === 'limit';
  const time = moment(endedAt ?? row.at);
  const Icon = isLimit ? Clock3 : how === 'stopped' ? CircleSlash : X;
  const says = isLimit ? t('chat.limitReached') : how === 'stopped' ? t('chat.stoppedAt', { time }) : how === 'lost' ? t('chat.cutAt', { agent, time }) : t('chat.failedAt', { time });
  return (
    <div className="mark-line" data-how={isLimit ? 'limit' : how}>
      <Icon aria-hidden />
      <p title={isLimit && error?.text ? said(error.text) : undefined}>
        {says}
        {/* Of a limit an agent says the same once more, in its own English. */}
        {error?.text && !isLimit && <span><bdi>{said(error.text)}</bdi></span>}
        {how === 'lost' && !error?.text && <span>{t('chat.cutNoReason')}</span>}
        {isLast && !place.isPart && !isLimit && (how === 'lost' || how === 'stopped') && <span>{t('chat.writeOn')}</span>}
      </p>
    </div>
  );
}

/** A line of the app between what was said: the agent was woken, another model answers, the context was folded, a notice. */
export function MarkLine({ icon: Icon, children, hint, end }: { icon: LucideIcon; children: string; hint?: ReactNode; /** What can be done about it, behind the words. */ end?: ReactNode }) {
  return (
    <div className="mark-line">
      <Icon aria-hidden />
      <div className="with-end">
        <p>
          <bdi>{children}</bdi>
          {hint && <span>{hint}</span>}
        </p>
        {end}
      </div>
    </div>
  );
}

/** The same with more behind it, for whoever wants to know. */
export function OpenMark({ icon: Icon, text, hint, more, isOpen, onOpen }: { icon: LucideIcon; text: string; hint?: string; more?: string; isOpen: boolean; onOpen(): void }) {
  return (
    <div className="mark-line">
      <Icon aria-hidden />
      <div>
        <button type="button" aria-expanded={isOpen} onClick={onOpen}><bdi>{text}</bdi><ChevronRight className="small" aria-hidden /></button>
        {hint && <span>{hint}</span>}
        {isOpen && more && <span>{more}</span>}
      </div>
    </div>
  );
}

/** Where the context was compacted, and behind it what the agent still knows of what stands above, where it said that. */
export function Folded({ item: { body: { reason, summary } }, isOpen, onOpen }: { item: ItemOf<'folded'>; isOpen: boolean; onOpen(): void }) {
  const text = t(reason === 'early' ? 'early.folded' : 'chat.folded');
  if (!summary) return <MarkLine icon={FoldVertical} hint={t('chat.foldedHint')}>{text}</MarkLine>;
  return (
    <div className="folded">
      <OpenMark icon={FoldVertical} text={text} hint={t('chat.foldedHint')} isOpen={isOpen} onOpen={onOpen} />
      {isOpen && <Prose text={summary} />}
    </div>
  );
}
