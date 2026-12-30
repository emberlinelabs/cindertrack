import { ChevronLeft, ChevronRight, Download, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import type { Shown } from './chat-place.tsx';
import './viewer.css';

/** Pictures of a message, large: arrows step through them, a press shows one in its own size, Escape and a press beside it close. */
export function Viewer({ pictures, first, onClose }: { pictures: Shown[]; first: number; onClose(): void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [at, setAt] = useState(first);
  const [isLarge, setLarge] = useState(false);
  const [broken, setBroken] = useState<string | null>(null);
  const { src, name, caption } = pictures[at]!;
  useEffect(() => {
    dialog.current!.showModal();
  }, []);
  const step = (by: number) => {
    if (!pictures[at + by]) return;
    setLarge(false);
    setAt(at + by);
  };
  return (
    <dialog
      ref={dialog}
      className="viewer"
      aria-label={caption ?? name}
      onClose={onClose}
      onClick={({ target, currentTarget }) => (target === currentTarget || (target as Element).tagName === 'FIGURE') && currentTarget.close()}
      onKeyDown={({ key }) => {
        const isBack = document.dir === 'rtl' ? 'ArrowRight' : 'ArrowLeft';
        if (key === 'ArrowLeft' || key === 'ArrowRight') step(key === isBack ? -1 : 1);
      }}
    >
      <header>
        <p>{!caption && <bdi>{name}</bdi>}{pictures.length > 1 && <span>{t('chat.pictureOf', { at: at + 1, count: pictures.length })}</span>}</p>
        {pictures.length > 1 && <Button icon={ChevronLeft} hint={t('chat.previousPicture')} off={at === 0} onPress={() => step(-1)} />}
        {pictures.length > 1 && <Button icon={ChevronRight} hint={t('chat.nextPicture')} off={at === pictures.length - 1} onPress={() => step(1)} />}
        <a href={src} download={name} aria-label={t('chat.downloadPicture')} title={t('chat.downloadPicture')}><Download aria-hidden /></a>
        <Button icon={X} hint={t('chat.close')} onPress={() => dialog.current!.close()} />
      </header>
      <figure data-large={isLarge || undefined}>
        {broken === src ? <p>{t('chat.pictureFailed')}: {name}</p> : (
          <button type="button" aria-label={t('chat.zoom')} aria-pressed={isLarge} onClick={() => setLarge(!isLarge)}><img src={src} alt={caption ?? name} referrerPolicy="no-referrer" onError={() => setBroken(src)} /></button>
        )}
      </figure>
      {caption && <p className="shows"><bdi>{caption}</bdi></p>}
    </dialog>
  );
}
