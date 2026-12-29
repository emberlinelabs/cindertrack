import { Expand, FileText, PenLine, Plus, RotateCw, Type, X } from 'lucide-react';
import { use, useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react';

import { mostAttached, mostPicture, type Attachment } from '../../protocol/events.ts';
import { late } from '../frame/late.ts';
import { Beside } from '../live/on-screen.ts';
import { useLineState } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { megabytes, number, share, t } from '../words/words.ts';
import { useDraft, writeDraft } from './draft.ts';
import { keepMarks } from './marks.ts';
import type { Markup } from './markup.tsx';
import { addFiles, addressOfFile, dropUpload, isPicture, isTooMuch, leaveOut, pastedAt, putBack, replaceFile, sendAgain, useUploads, wholeOf, type Upload } from './uploads.ts';
import './attachments.css';

const megabyte = 1024 * 1024;
const why = { going: 'box.uploading', failed: 'box.notUploaded', large: 'box.tooLarge' } as const;

/** The files that go with the message, each to be taken away; one that could not come along says why. */
export function Attachments({ name, chatId, canSee, agent }: { name: string; chatId: string; canSee: boolean; agent: string }): ReactNode {
  const { files } = useDraft(name);
  const uploads = useUploads(name);
  const [marking, setMarking] = useState<{ Sheet: typeof Markup; file: Attachment } | 'failed' | null>(null);
  const { is } = useLineState();
  const again = useEffectEvent(() => { for (const upload of uploads) if (upload.state === 'failed') sendAgain(chatId, upload); });
  useEffect(() => { if (is === 'on') again(); }, [is]);
  if (files.length === 0 && uploads.length === 0) return null;
  const tooMuch = uploads.filter(isTooMuch).length;
  const take = ({ path }: Attachment) => writeDraft(name, (now) => ({ ...now, files: now.files.filter((one) => one.path !== path) }));
  // Few pictures are marked: what it takes is loaded when one is.
  const mark = (file: Attachment) => late(() => import('./markup.tsx')).then(({ Markup: Sheet }) => setMarking({ Sheet, file }), () => setMarking('failed'));
  return (
    <>
      <ul className="attachments" aria-label={t('box.files')}>
        {files.map((file) => (
          <Attached key={file.path} file={file} chatId={chatId} onMark={() => mark(file)}>
            {pastedAt(file.path) !== undefined && file.bytes < megabyte && <Button kind="bare" icon={Type} hint={t('box.backToText')} onPress={() => putBack(name, file, chatId).catch(() => {})} />}
            {wholeOf(file.path) && <Button kind="bare" icon={Expand} hint={t('box.sendWhole', { size: megabytes(wholeOf(file.path)!.size) })} onPress={async () => void (await replaceFile(name, chatId, file.path, wholeOf(file.path)!))} />}
            <Button kind="bare" icon={X} hint={t('box.remove', { name: file.name })} onPress={() => take(file)} />
          </Attached>
        ))}
        {uploads.map((upload) => (
          <li key={upload.id} data-state={upload.state}>
            <FileText aria-hidden="true" />
            {!(upload.state === 'going' && upload.file.type.startsWith('image/')) && <span className="name"><bdi>{upload.file.name}</bdi></span>}
            <small role={upload.state === 'going' ? undefined : 'alert'}>{reasonOf(upload)}</small>
            {upload.state === 'failed' && <Button kind="bare" icon={RotateCw} hint={t('state.tryAgain')} onPress={() => sendAgain(chatId, upload)} />}
            <Button kind="bare" icon={X} hint={t('box.remove', { name: upload.file.name })} onPress={() => dropUpload(name, upload.id)} />
          </li>
        ))}
      </ul>
      {tooMuch > 0 ? (
        <div className="left-out" role="status"><p className="note">{t('box.cannotGo', { count: tooMuch })}</p><Button kind="bare" onPress={() => leaveOut(name)} label={t('box.leaveOut')} /></div>
      ) : uploads.length > 0 && <p className="note" role="status">{t(uploads.some(({ state }) => state === 'failed') ? 'box.fileStuck' : 'box.waitsForFiles')}</p>}
      {!canSee && files.some(isPicture) && <p className="note" role="status">{t('box.noPictures', { agent })}</p>}
      {marking === 'failed' && <p className="note" role="alert">{t('box.markUpFailed')}</p>}
      {marking && marking !== 'failed' && (
        <marking.Sheet
          file={marking.file} chatId={chatId} onClose={() => setMarking(null)}
          onKeep={async (marked, from, steps) => keepMarks((await replaceFile(name, chatId, marking.file.path, marked)).path, { from, steps, inIt: steps })}
        />
      )}
    </>
  );
}

/** A picture shows itself and needs no name. A large one says how large it goes; one that only has the name of a picture is a file like any other. */
function Attached({ file, chatId, onMark, children }: { file: Attachment; chatId: string; onMark: () => void; children: ReactNode }) {
  const [seen, setSeen] = useState<{ width: number; height: number } | 'none' | null>(null);
  const address = addressOfFile(file.path, chatId);
  const isShown = isPicture(file) && seen !== 'none';
  return (
    <li>
      {isShown ? (
        <a href={address} target="_blank" rel="noreferrer">
          <img src={address} alt={file.name} onLoad={({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => setSeen({ width, height })} onError={() => setSeen('none')} />
        </a>
      ) : <FileText aria-hidden="true" />}
      {!isShown && <span className="name"><bdi>{file.name}</bdi></span>}
      {seen === 'none' ? <small>{t('box.noPicture')}</small> : seen && Math.max(seen.width, seen.height) >= mostPicture.side && <small><bdi dir="ltr">{number(seen.width)} × {number(seen.height)}</bdi></small>}
      {isShown && canBeMarked(file) && <Button kind="bare" icon={PenLine} hint={t('box.markUp')} onPress={onMark} />}
      {children}
    </li>
  );
}
/** One that moves would stand still, and a drawing of lines would become dots. */
const canBeMarked = ({ mime }: Attachment) => /^image\/(?!svg|gif)/.test(mime);
function reasonOf({ state, share: gone }: Upload): string {
  if (state === 'left') return t('box.tooMany', { count: mostAttached.files });
  return state === 'going' && gone && gone < 1 ? t('box.uploadingShare', { share: share(gone) }) : t(why[state], { size: megabytes(mostAttached.bytes) });
}

/** Opens the browser's own way to choose files. `children` is given how. */
export function FileField({ name, chatId, children }: { name: string; chatId: string; children(choose: () => void): ReactNode }): ReactNode {
  const field = useRef<HTMLInputElement>(null);
  return (
    <>
      {children(() => field.current!.click())}
      <input ref={field} type="file" multiple hidden onChange={({ currentTarget }) => { addFiles(name, chatId, [...currentTarget.files!]); currentTarget.value = ''; }} />
    </>
  );
}
/** Beside an answer, where nothing else can be added. */
export const AddFiles = (of: { name: string; chatId: string }): ReactNode => (
  <FileField {...of}>{(choose) => <Button kind="bare" icon={Plus} hint={t('box.addFiles')} onPress={choose} />}</FileField>
);

/** Files may be dropped anywhere on the page: one that misses the box must not take the page away. Of two chats the one below them has them; one in the panel none but those. */
export function useDrop(onFiles: (files: File[]) => void, chatId: string): boolean {
  const [isOver, setOver] = useState(false);
  const isBeside = use(Beside);
  useEffect(() => {
    const holds = (event: DragEvent) => event.dataTransfer?.types.includes('Files') ?? false;
    const isOther = ({ target }: DragEvent) => {
      const below = target instanceof Element ? target.closest<HTMLElement>('[data-chat]')?.dataset.chat : undefined;
      return below === undefined ? isBeside : below !== chatId;
    };
    const over = (event: DragEvent) => {
      if (isOther(event)) return setOver(false);
      if (!holds(event) || event.defaultPrevented) return;
      event.preventDefault();
      setOver(true);
    };
    const leave = (event: DragEvent) => {
      if (!event.relatedTarget) setOver(false);
    };
    const drop = (event: DragEvent) => {
      setOver(false);
      if (!holds(event) || event.defaultPrevented || isOther(event)) return;
      event.preventDefault();
      onFiles([...event.dataTransfer!.files]);
    };
    addEventListener('dragover', over);
    addEventListener('dragleave', leave);
    addEventListener('drop', drop);
    return () => {
      removeEventListener('dragover', over);
      removeEventListener('dragleave', leave);
      removeEventListener('drop', drop);
    };
  }, [onFiles, chatId, isBeside]);
  return isOver;
}
