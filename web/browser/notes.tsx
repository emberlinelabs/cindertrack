import { MousePointerClick, PenLine, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { mostAttached, type Attachment } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { writeDraft } from '../chat/draft.ts';
import { addFiles } from '../chat/uploads.ts';
import { useKept } from '../frame/kept.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import './notes.css';

/** One thing somebody has something to say about: a thing of the page, or what they drew on a picture of it. */
export interface Note {
  id: string;
  name: string;
  /** What it is, for the message. */
  words: string;
  /** The core has the picture of a thing already; that of a drawing goes out with the message. */
  picture: Attachment | File | null;
  says: string;
}
const pathName = (path: string) => path.slice(path.lastIndexOf('/') + 1);
/** So that the agent knows which picture belongs to which note. */
const fileOf = (picture: Note['picture']) => (picture === null ? null : picture instanceof File ? picture.name : pathName(picture.path));

/** The words of all notes, each with its number and the name of its picture. */
export const wordsOf = (notes: Note[]): string =>
  notes.map(({ says, words, picture }, index) => [`${index + 1}. ${says.trim()}`.trim(), words, picture && t('browser.note.picture', { name: fileOf(picture)! })].filter(Boolean).join('\n')).join('\n\n');

/** The notes of a chat, gathered until they go into its message together. */
export function useNotes(chatId: string) {
  const [notes, keepNotes] = useKept<Note[]>(`browser notes ${chatId}`, []);
  // The core takes a moment to say what a thing is: by then another one may have come.
  const now = useRef(notes);
  now.current = notes;
  const change = (next: (notes: Note[]) => Note[]) => keepNotes((now.current = next(now.current)));
  return {
    notes,
    isFull: notes.length >= mostAttached.files,
    add: (note: Omit<Note, 'id' | 'says'>) => change((all) => (all.length < mostAttached.files ? [...all, { ...note, id: newId(), says: '' }] : all)),
    say: (id: string, says: string) => change((all) => all.map((one) => (one.id === id ? { ...one, says } : one))),
    drop: (id: string) => change((all) => all.filter((one) => one.id !== id)),
    /** All of it at once, behind what stands in the box. */
    intoChat(): void {
      const kept = notes.flatMap(({ picture }) => (picture !== null && !(picture instanceof File) ? [picture] : []));
      writeDraft(chatId, (now) => ({ ...now, text: [now.text, wordsOf(notes)].filter(Boolean).join('\n\n'), files: [...now.files, ...kept] }));
      const drawn = notes.flatMap(({ picture }) => (picture instanceof File ? [picture] : []));
      if (drawn.length > 0) addFiles(chatId, chatId, drawn);
      change(() => []);
    },
  };
}
export type Notes = ReturnType<typeof useNotes>;

/** The tray under the page: what was gathered, with a field for each. */
export function NoteTray({ notes: { notes, isFull, say, drop }, isPointing, canPoint, onPoint, onDraw, onAll, onClose }: { notes: Notes; isPointing: boolean; canPoint: boolean; onPoint: () => void; onDraw: () => void; onAll: () => void; onClose: () => void }) {
  const last = notes.at(-1)?.id;
  const known = useRef(last);
  const list = useRef<HTMLOListElement>(null);
  // What was just added wants its words. On a phone the keyboard would lie over the page.
  useEffect(() => {
    if (last && last !== known.current && !matchMedia('(pointer: coarse)').matches) list.current?.querySelector<HTMLElement>('li:last-child textarea')?.focus();
    known.current = last;
  }, [last]);
  return (
    <section className="browser-notes" aria-label={t('browser.note.title')}>
      <header>
        <h3>{t('browser.note.title')}</h3>
        <Button icon={MousePointerClick} label={t('browser.point')} on={isPointing} off={!canPoint || isFull} onPress={onPoint} />
        <Button icon={PenLine} label={t('browser.note.draw')} off={!canPoint || isFull} onPress={onDraw} />
        <Button icon={X} hint={t('frame.close')} onPress={onClose} />
      </header>
      {notes.length === 0 ? <p>{t('browser.note.none')}</p> : (
        <ol ref={list}>
          {notes.map(({ id, name, says }) => (
            <li key={id}>
              <bdi>{name}</bdi>
              <Button icon={X} hint={t('browser.note.drop', { name })} onPress={() => drop(id)} />
              <textarea className="wrote" rows={1} value={says} aria-label={t('browser.note.of', { name })} placeholder={t('browser.note.write')} onChange={(event) => say(id, event.target.value)} />
            </li>
          ))}
        </ol>
      )}
      {notes.length > 0 && <Button label={t('browser.allIntoChat')} onPress={onAll} />}
    </section>
  );
}

interface Place { x: number; y: number }

/** A picture of the page that stands still, to draw on. */
export function DrawOver({ picture, name, onDone, onNo }: { picture: HTMLCanvasElement; name: string; onDone: (file: File) => void; onNo: () => void }): ReactNode {
  const sheet = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<Place[][]>([]);
  const [count, setCount] = useState(0);
  // The page goes on under it, and its picture with it.
  const [still] = useState(() => {
    const copy = document.createElement('canvas');
    Object.assign(copy, { width: picture.width, height: picture.height });
    copy.getContext('2d')!.drawImage(picture, 0, 0);
    return copy;
  });
  const paint = () => {
    const pen = sheet.current!.getContext('2d')!;
    pen.drawImage(still, 0, 0);
    Object.assign(pen, { strokeStyle: getComputedStyle(sheet.current!).color, lineWidth: Math.max(3, still.width / 250), lineCap: 'round', lineJoin: 'round' });
    for (const [first, ...rest] of strokes.current) {
      pen.beginPath();
      pen.moveTo(first!.x, first!.y);
      // A dot is a line that goes nowhere.
      for (const { x, y } of rest.length > 0 ? rest : [first!]) pen.lineTo(x, y);
      pen.stroke();
    }
  };
  useEffect(() => {
    paint();
    sheet.current!.focus({ preventScroll: true });
  }, []);
  const isOnScreen = useOnScreen();
  useEffect(() => {
    if (!isOnScreen) return;
    // Before anybody else: Esc would close the panel as well.
    const hear = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onNo();
    };
    addEventListener('keydown', hear, true);
    return () => removeEventListener('keydown', hear, true);
  }, [isOnScreen]);

  const placeOf = ({ clientX, clientY }: PointerEvent): Place => {
    const box = sheet.current!.getBoundingClientRect();
    return { x: ((clientX - box.left) / box.width) * still.width, y: ((clientY - box.top) / box.height) * still.height };
  };
  const isDrawing = useRef<number | null>(null);
  const undo = () => {
    strokes.current.pop();
    setCount(strokes.current.length);
    paint();
  };
  const done = () => sheet.current!.toBlob((data) => data && onDone(new File([data], `drawn-${newId()}.png`, { type: 'image/png' })), 'image/png');
  const lift = () => void (isDrawing.current = null);
  return (
    <div className="draw-over">
      <div>
        <canvas
          ref={sheet} width={still.width} height={still.height} role="img" aria-label={name} tabIndex={-1}
          onPointerDown={(event) => {
            if (isDrawing.current !== null || event.button !== 0) return;
            isDrawing.current = event.pointerId;
            event.currentTarget.setPointerCapture(event.pointerId);
            strokes.current.push([placeOf(event)]);
            setCount(strokes.current.length);
            paint();
          }}
          onPointerMove={(event) => {
            if (event.pointerId !== isDrawing.current) return;
            strokes.current.at(-1)!.push(placeOf(event));
            paint();
          }}
          onPointerUp={lift} onPointerCancel={lift}
        />
      </div>
      <p className="browser-says" role="status">
        <span>{t('browser.note.drawing')}</span>
        <Button icon={Undo2} hint={t('browser.note.undo')} off={count === 0} onPress={undo} />
        <Button kind="bare" label={t('panel.no')} hint="esc" onPress={onNo} />
        <Button label={t('browser.note.add')} off={count === 0} onPress={done} />
      </p>
    </div>
  );
}
