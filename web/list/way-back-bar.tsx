import { Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useKey } from '../frame/keys.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { drop, failed, lastNote, takeBack, useNote } from './way-back.ts';
import './way-back-bar.css';

const stays = 8000;

/** What was just done, with the way back. It waits as long as somebody points at it or has the focus in it. */
export function WayBack() {
  const note = useNote();
  const [isWatched, setWatched] = useState(false);
  const bar = useRef<HTMLDivElement>(null);
  const undo = () => {
    const last = lastNote();
    if (last?.back) void takeBack(last, failed);
  };
  useKey('mod+Z', undo);
  const id = note?.id;

  useEffect(() => {
    if (id === undefined || isWatched) return;
    const timer = setTimeout(() => drop(id), stays);
    return () => clearTimeout(timer);
  }, [id, isWatched]);
  useEffect(() => {
    if (id === undefined) return;
    const it = bar.current!;
    // Over whatever has been opened since, a menu or the finder.
    it.hidePopover();
    it.showPopover();
  }, [id]);
  // What goes away under the pointer tells nobody that it was left.
  useEffect(() => { if (id === undefined) setWatched(false); }, [id]);

  return (
    <div role="status">
      {note && (
        <div
          className="way-back" ref={bar} popover="manual" onPointerEnter={() => setWatched(true)} onPointerLeave={() => setWatched(false)}
          onFocus={() => setWatched(true)} onBlur={() => setWatched(false)}
        >
          <span><bdi>{note.text}</bdi></span>
          {note.back && <Button kind="bare" icon={Undo2} label={t('list.undo')} hint="⌘Z" onPress={undo} />}
          <Button kind="bare" icon={X} hint={t('frame.close')} onPress={() => drop(note.id)} />
        </div>
      )}
    </div>
  );
}
