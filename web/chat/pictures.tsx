import { ChevronLeft, ChevronRight, Maximize, ZoomIn, ZoomOut } from 'lucide-react';
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import type { Ask } from '../../protocol/events.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { areBeside, moved, nearer, wholePicture, type Look } from './look.ts';
import { sawPictures, seeFirst, seenPictures, whereOf, type Picture } from './see-first.ts';
import { addressOfFile } from './uploads.ts';
import './pictures.css';

/** Somebody is in the middle of a word: nothing may take the keys away from them. */
function isWriting(): boolean {
  const field = document.activeElement;
  return (field instanceof HTMLTextAreaElement || field instanceof HTMLInputElement) && field.value !== '';
}

export interface Seeing {
  pictures: Picture[];
  missing: Picture[];
  isOpen: boolean;
  open(): void;
  close(): void;
  /** Which question is answered now, and what was chosen in it: where one picture is seen at a time, it is that one. */
  at: { questionId: string; optionId?: string } | null;
  look(questionId: string, optionId?: string): void;
  lost(path: string): void;
}

/**
 * See first, then choose: the pictures of a question open by themselves, before the choices. `name` says what the pictures belong to, so that
 * those of one turn or of one round of a goal are not opened twice.
 */
export function useSeeFirst(ask: Ask | NonNullable<GoalLine['question']>, name: string): Seeing {
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  const [before] = useState(() => seenPictures(name));
  const { pictures, opens, missing } = seeFirst(ask, before, broken);
  const [wish, setWish] = useState<'by-itself' | 'open' | 'closed'>('by-itself');
  const [waits, setWaits] = useState(isWriting);
  const [at, setAt] = useState<Seeing['at']>(null);
  const canShow = pictures.length > missing.length;
  const isOpen = canShow && (wish === 'open' || (wish === 'by-itself' && opens.length > 0 && !waits));

  useEffect(() => {
    if (!waits) return;
    const over = new AbortController();
    const { signal } = over;
    let isPressed = false;
    // A press takes the focus away before it is a click: opened in between, the pictures would swallow it.
    const look = () => void setTimeout(() => { if (!isPressed && !signal.aborted) setWaits(isWriting()); });
    addEventListener('focusout', look, { signal });
    addEventListener('input', () => setWaits(isWriting()), { signal });
    addEventListener('pointerdown', () => void (isPressed = true), { signal, capture: true });
    for (const end of ['pointerup', 'pointercancel']) addEventListener(end, () => { isPressed = false; look(); }, { signal, capture: true });
    return () => over.abort();
  }, [waits]);

  return {
    pictures, missing, isOpen, at,
    open: () => setWish('open'),
    close: useCallback(() => setWish('closed'), []),
    look: useCallback((questionId: string, optionId?: string) => setAt({ questionId, ...(optionId !== undefined && { optionId }) }), []),
    lost: useCallback((path: string) => setBroken((all) => new Set(all).add(path)), []),
  };
}

/** `name` as given to `useSeeFirst`; `children` are the answers: they stay in reach below the pictures. */
export function Pictures({ name, title, seeing, children }: { name: string; title: string; seeing: Seeing; children?: ReactNode }): ReactNode {
  const { pictures, missing, isOpen, close, lost } = seeing;
  // Closed by itself and not taken away: only so the browser gives the focus back.
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    if (!isOpen || dialog.current!.open) return;
    dialog.current!.showModal();
    // To the pictures, not to a button: an Enter on its way answers nothing.
    dialog.current!.querySelector<HTMLElement>('.stage')!.focus();
  }, [isOpen]);
  if (!isOpen) return null;
  const gone = new Set(missing.map(({ path }) => path));
  const shown = pictures.filter(({ path }) => !gone.has(path));

  return (
    <dialog ref={dialog} className="pictures" aria-labelledby={heading} onClose={close}>
      <header>
        <h1 id={heading}>{title}</h1>
        <Button kind="bare" onPress={() => dialog.current!.close()} label={t('ask.backToAsk')} />
      </header>
      <Stage pictures={shown} name={name} chosen={shown.findIndex(({ option }) => option && option.questionId === seeing.at?.questionId && (seeing.at.optionId === undefined || option.optionId === seeing.at.optionId))} since={seeing.at} onLost={lost} />
      <Missing pictures={missing} />
      {children && <div className="answers-below">{children}</div>}
    </dialog>
  );
}

/** What should have been seen and cannot be: by name, never left out in silence. */
export function Missing({ pictures }: { pictures: Picture[] }): ReactNode {
  if (pictures.length === 0) return null;
  return (
    <div className="pictures-missing" role="status">
      <p>{t('ask.someMissing')}</p>
      <ul>{pictures.map((picture) => <li key={whereOf(picture)}>{t('ask.pictureMissing', { path: whereOf(picture) })}</li>)}</ul>
    </div>
  );
}

const gap = 16;
const swipe = 48;

/** Side by side where each has room, else one after the other. Looking closer moves all of them alike, so that they can be compared. */
function Stage({ pictures, name, chosen, since, onLost }: { pictures: Picture[]; name: string; /** The picture of what was chosen, or -1. */ chosen: number; /** Another one with each press, also on the same choice. */ since: object | null; onLost(path: string): void }): ReactNode {
  const stage = useRef<HTMLDivElement>(null);
  const look = useRef<Look>(wholePicture);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const [at, setAt] = useState(0);
  const [isNear, setNear] = useState(false);
  const [width, setWidth] = useState(0);
  const beside = areBeside(pictures.length, width, gap);
  const index = Math.min(at, pictures.length - 1);

  useEffect(() => {
    const element = stage.current!;
    const watcher = new ResizeObserver(() => setWidth(element.clientWidth));
    watcher.observe(element);
    setWidth(element.clientWidth);
    // React listens to a wheel passively, and then the page would be made larger.
    const wheel = (event: WheelEvent) => {
      event.preventDefault();
      const by = Math.exp(-event.deltaY * (event.ctrlKey ? 0.01 : 0.002));
      show(nearer(look.current, by, inFrame(event), frame()));
    };
    element.addEventListener('wheel', wheel, { passive: false });
    return () => {
      watcher.disconnect();
      element.removeEventListener('wheel', wheel);
    };
  }, []);

  const frames = () => [...stage.current!.querySelectorAll<HTMLElement>('figure:not([hidden]) > .frame')];
  const frame = () => {
    const { clientWidth, clientHeight } = frames()[0]!;
    return { width: clientWidth, height: clientHeight };
  };
  /** Counted from the middle of the picture it is over. */
  function inFrame({ clientX, clientY }: { clientX: number; clientY: number }) {
    const boxes = frames().map((one) => one.getBoundingClientRect());
    const box = boxes.find((one) => clientX >= one.left && clientX <= one.right) ?? boxes[0]!;
    return { x: clientX - box.left - box.width / 2, y: clientY - box.top - box.height / 2 };
  }
  function show(next: Look): void {
    look.current = next;
    // Not through React: this follows a finger.
    for (const picture of stage.current!.querySelectorAll('img')) picture.style.transform = `translate(${next.x}px, ${next.y}px) scale(${next.scale})`;
    setNear(next.scale > 1);
  }
  useEffect(() => {
    if (chosen < 0) return;
    setAt(chosen);
    show(wholePicture);
  }, [since]);
  const middle = { x: 0, y: 0 };
  const zoom = (by: number) => show(nearer(look.current, by, middle, frame()));
  const go = (step: number) => {
    if (beside) return;
    setAt(Math.min(pictures.length - 1, Math.max(0, index + step)));
    show(wholePicture);
  };

  function onKeyDown(event: KeyboardEvent): void {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const isRtl = getComputedStyle(event.currentTarget).direction === 'rtl';
    const deeds: Record<string, () => void> = {
      ArrowLeft: () => go(isRtl ? 1 : -1), ArrowRight: () => go(isRtl ? -1 : 1), '+': () => zoom(1.5), '=': () => zoom(1.5), '-': () => zoom(1 / 1.5), 0: () => show(wholePicture),
    };
    const deed = deeds[event.key];
    if (!deed) return;
    event.preventDefault();
    deed();
  }

  const pressedAt = useRef({ x: 0, y: 0 });
  function onPointerDown(event: PointerEvent): void {
    if ((event.target as Element).closest('button')) return;
    stage.current!.setPointerCapture(event.pointerId);
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    pressedAt.current = { x: event.clientX, y: event.clientY };
  }
  function onPointerMove(event: PointerEvent): void {
    const before = fingers.current.get(event.pointerId);
    if (!before) return;
    const now = { x: event.clientX, y: event.clientY };
    const other = [...fingers.current].find(([id]) => id !== event.pointerId)?.[1];
    fingers.current.set(event.pointerId, now);
    if (!other) {
      if (look.current.scale > 1) show(moved(look.current, now.x - before.x, now.y - before.y, frame()));
      return;
    }
    const apart = (one: { x: number; y: number }) => Math.hypot(one.x - other.x, one.y - other.y);
    show(nearer(look.current, apart(now) / Math.max(1, apart(before)), inFrame({ clientX: (now.x + other.x) / 2, clientY: (now.y + other.y) / 2 }), frame()));
  }
  function onPointerUp(event: PointerEvent): void {
    const isAlone = fingers.current.size === 1;
    if (!fingers.current.delete(event.pointerId) || !isAlone || event.type === 'pointercancel' || look.current.scale > 1) return;
    const [x, y] = [event.clientX - pressedAt.current.x, event.clientY - pressedAt.current.y];
    if (Math.abs(x) < swipe || Math.abs(x) < 2 * Math.abs(y)) return;
    go(x < 0 === (getComputedStyle(event.currentTarget).direction === 'ltr') ? 1 : -1);
  }

  return (
    <>
      <div
        ref={stage} className="stage" role="group" aria-label={t('ask.pictures')} tabIndex={0} data-near={isNear || undefined}
        onKeyDown={onKeyDown} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
        onDoubleClick={(event) => show(look.current.scale > 1 ? wholePicture : nearer(look.current, 2.5, inFrame(event), frame()))}
      >
        {/* All of them load at once: so the next one is there, and one that is lost is known before the choice. */}
        {pictures.map((picture, place) => (
          <Shown key={picture.path} picture={picture} isShown={beside || place === index} onSeen={() => sawPictures(name, [picture.path])} onLost={() => onLost(picture.path)} />
        ))}
      </div>
      <nav className="picture-tools">
        {!beside && pictures.length > 1 && (
          <>
            <Button kind="bare" icon={ChevronLeft} hint={t('ask.previous')} onPress={() => go(-1)} off={index === 0} />
            <span aria-live="polite">{t('ask.picture', { step: index + 1, count: pictures.length })}</span>
            <Button kind="bare" icon={ChevronRight} hint={t('ask.following')} onPress={() => go(1)} off={index === pictures.length - 1} />
          </>
        )}
        <span className="push" />
        <Button kind="bare" icon={ZoomOut} hint={t('ask.further')} onPress={() => zoom(1 / 1.5)} off={!isNear} />
        <Button kind="bare" icon={ZoomIn} hint={t('ask.nearer')} onPress={() => zoom(1.5)} />
        <Button kind="bare" icon={Maximize} hint={t('ask.whole')} onPress={() => show(wholePicture)} off={!isNear} />
      </nav>
    </>
  );
}

function Shown({ picture, isShown, onSeen, onLost }: { picture: Picture; isShown: boolean; onSeen(): void; onLost(): void }): ReactNode {
  const [isThere, setThere] = useState(false);
  const caption = picture.caption || picture.name;
  useEffect(() => {
    if (isThere && isShown) onSeen();
  }, [isThere, isShown]);
  return (
    <figure hidden={!isShown}>
      <div className="frame">
        {!isThere && <p>{t('ask.loadingPicture')}</p>}
        <img
          src={addressOfFile(picture.path)} alt={caption} draggable={false} decoding="async" hidden={!isThere}
          onLoad={() => setThere(true)} onError={onLost}
        />
      </div>
      <figcaption><bdi>{caption}</bdi></figcaption>
    </figure>
  );
}
