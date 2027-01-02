import { Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useKey } from '../frame/keys.ts';
import { Behind } from '../parts/behind.tsx';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { drop, failed, lastNote, takeBack, useNote, useNotesBehind } from './way-back.ts';
import './way-back-bar.css';

const stays = 8000;

/** Whoever comes back by a press in a frame of the page gives the window no focus: then the pointer over the page tells it. */
const signs = ['focus', 'blur', 'pointerover'] as const;
const onTurn = (listener: () => void) => {
  document.addEventListener('visibilitychange', listener);
  for (const name of signs) window.addEventListener(name, listener);
  return () => {
    document.removeEventListener('visibilitychange', listener);
    for (const name of signs) window.removeEventListener(name, listener);
  };
};
const isLooked = () => document.visibilityState === 'visible' && document.hasFocus();

/** What was just done, with the way back. It waits as long as somebody points at it or has the focus in it, and while nobody is at the window. */
export function WayBack() {
  const note = useNote();
  const behind = useNotesBehind();
  const [isWatched, setWatched] = useState(false);
  const isHeld = !useSyncExternalStore(onTurn, isLooked) || isWatched;
  const bar = useRef<HTMLDivElement>(null);
  const undo = () => {
    const last = lastNote();
    if (last?.back) void takeBack(last, failed);
  };
  useKey('mod+Z', undo);
  const id = note?.id;

  useEffect(() => {
    if (id === undefined || isHeld) return;
    const timer = setTimeout(() => drop(id), stays);
    return () => clearTimeout(timer);
  }, [id, isHeld]);
  useEffect(() => {
    if (id === undefined) return;
    const it = bar.current!;
    it.style.insetBlockEnd = '';
    // Over whatever has been opened since, a menu or the finder.
    it.hidePopover();
    it.showPopover();
  }, [id]);
  // What goes away under the pointer tells nobody that it was left.
  useEffect(() => { if (id === undefined) setWatched(false); }, [id]);

  /** It stands over the foot of the talk, which may lose a line at this very press: under a finger or a pointer it stays where it is. */
  const hold = () => { bar.current!.style.insetBlockEnd = `${innerHeight - bar.current!.getBoundingClientRect().bottom}px`; };

  return (
    <div role="status">
      {note && (
        <div
          className="way-back" ref={bar} popover="manual" onPointerEnter={() => { hold(); setWatched(true); }} onPointerLeave={() => { bar.current!.style.insetBlockEnd = ''; setWatched(false); }}
          onFocus={() => setWatched(true)} onBlur={() => setWatched(false)}
        >
          {/* Drawn anew whenever its time begins anew. */}
          {note.back && !isHeld && <i key={note.id} aria-hidden="true" />}
          <Behind count={behind} />
          <span><bdi>{note.text}</bdi></span>
          {note.offer && <Button kind="bare" label={note.offer.label} onPress={() => { drop(note.id); note.offer!.go(); }} />}
          {note.back && <Button kind="bare" icon={Undo2} label={t('list.undo')} hint="⌘Z" onPress={undo} />}
          <Button kind="bare" icon={X} hint={t('frame.close')} onPress={() => drop(note.id)} />
        </div>
      )}
    </div>
  );
}
