import { useEffect, useId, useRef, type ReactNode } from 'react';
import './dialog.css';

/** Only before something is lost for good. Esc, a press beside it and the way back of the phone all mean no. */
export function Dialog({ name, open, onClose, answers, children }: { name: string; open: boolean; onClose: () => void; answers: ReactNode; children?: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    if (open && !dialog.current!.open) dialog.current!.showModal();
    if (!open && dialog.current!.open) dialog.current!.close();
  }, [open]);
  return (
    <dialog
      className="dialog" ref={dialog} aria-labelledby={id} onClose={() => { if (open) onClose(); }}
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
