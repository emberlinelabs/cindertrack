import { ArrowRight, ThumbsUp } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { visible } from '../../protocol/visible.ts';
import { t } from '../words/words.ts';
import './options.css';

interface Option {
  id: string;
  label: string;
  note?: string;
}

/**
 * The answers to a question: one frame, a line for each. An arrow sends at once; with `chosen` there is a tick in its place, which only chooses.
 * `due`: the act that is due in this view. `advised`: what the agent recommends. `children`: the last line, for words of one's own.
 */
export function Options({ about, options, chosen, many = false, isCode = false, due, advised = [], off, onPick, children }: {
  about: string; options: Option[]; chosen?: string[]; many?: boolean; isCode?: boolean; due?: string; advised?: string[]; off: boolean;
  /** A second press does nothing until the promise has settled; whoever gives one tells its failure. */
  onPick(optionId: string): void | Promise<void>; children?: ReactNode;
}): ReactNode {
  const [held, setHeld] = useState(false);
  const still = off || held;
  function press(optionId: string): void {
    if (still) return;
    const done = onPick(optionId);
    if (!done) return;
    setHeld(true);
    void done.finally(() => setHeld(false));
  }
  return (
    <div className="options">
      {options.length > 0 && (
        <ul role={chosen && (many ? 'group' : 'radiogroup')} aria-label={about}>
          {options.map(({ id, label, note }) => (
            <li key={id}>
              <button
                type="button" role={chosen && (many ? 'checkbox' : 'radio')} aria-checked={chosen?.includes(id)} aria-disabled={still || undefined}
                data-due={(id === due && !chosen) || undefined} onClick={() => press(id)}
              >
                <span className="said">
                  {isCode ? <code dir="ltr">{visible(label)}</code> : <bdi>{visible(label)}</bdi>}
                  {note && <small><bdi>{note}</bdi></small>}
                  {advised.includes(id) && <small className="advised"><ThumbsUp className="small" aria-hidden="true" />{t('ask.recommended')}</small>}
                </span>
                {chosen ? <span className="tick" aria-hidden="true" /> : <span className="go" aria-hidden="true"><ArrowRight /></span>}
              </button>
            </li>
          ))}
        </ul>
      )}
      {children}
    </div>
  );
}
