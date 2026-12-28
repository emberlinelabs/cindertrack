import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useOnScreen } from '../live/on-screen.ts';
import './dialog.css';

/** Only before something is lost for good. Esc, a press beside it and the way back of the phone all mean no. */
export function Dialog({ name, open, onClose, answers, children }: { name: string; open: boolean; onClose: () => void; answers: ReactNode; children?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  // In a panel nobody sees it would hold the whole page, and nobody could answer it.
  const isSeen = useOnScreen() && open;
  useEffect(() => {
    if (isSeen && !dialog.current!.open) dialog.current!.showModal();
    if (!isSeen && dialog.current!.open) dialog.current!.close();
  }, [isSeen]);
  return (
    <dialog
      className="dialog" ref={dialog} aria-labelledby={id} onClose={() => { if (isSeen) onClose(); }}
      onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}
    >
      <div>
        <h2 id={id}>{name}</h2>
        {children}
        <footer>{answers}</footer>
      </div>
    </dialog>
  );
}
