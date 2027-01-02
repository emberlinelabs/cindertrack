import { ChevronDown, type LucideIcon } from 'lucide-react';
import { isValidElement, useState, type ReactElement } from 'react';
import { tellFailed } from '../list/way-back.ts';
import { Kbd } from './kbd.tsx';
import { Tip } from './tip.tsx';
import './button.css';

export interface ButtonProps {
  kind?: 'plain' | 'bare' | 'main';
  icon?: LucideIcon | ReactElement;
  label?: string;
  /** What a screen reader says where the label is shorter than what is meant; it holds the label. */
  name?: string;
  /** The key that does the same ("⌘⏎", "esc"), written behind the label; or a few words, shown as a tip. Without a label it is the name of the drawing. */
  hint?: string;
  /** Behind the name of a drawing, in its tip: the key that does the same, as `keyWords` writes it. */
  keys?: string;
  /** What is happening, once it takes longer than a second: it stands in the place of the label, and pressing does nothing. */
  busy?: string | false;
  /** A second press does nothing until the promise has settled. One that fails is told to the person, so whoever says it better catches it first. */
  onPress?: () => void | Promise<void>;
  off?: boolean;
  /** For a button that keeps something open or switched on. */
  on?: boolean;
  /** It opens a list to choose from, and says so with a chevron. */
  opens?: boolean;
}

const isKey = (hint = '') => /^(?:[⌘⌥⇧⌃]*\S|esc)$/i.test(hint);

export function Button({ kind = 'plain', icon: Icon, label, name, hint, keys, busy = false, onPress, off = false, on, opens = false }: ButtonProps) {
  const [held, setHeld] = useState(false);
  const still = off || held || Boolean(busy);
  const isKeyed = Boolean(label) && isKey(hint);
  const words = busy || label;
  const press = () => {
    if (still) return;
    const done = onPress?.();
    if (!done) return;
    setHeld(true);
    return done.catch(tellFailed).finally(() => setHeld(false));
  };
  const button = (
    <button
      type="button" className="button" data-kind={kind} data-tool={words ? undefined : ''} aria-label={words ? name : [hint, keys].filter(Boolean).join(' ') || undefined} aria-pressed={on}
      aria-description={words && !isKeyed ? hint : undefined} aria-disabled={still || undefined} aria-busy={held || Boolean(busy) || undefined} onClick={() => void press()}
    >
      {isValidElement(Icon) ? Icon : Icon && <Icon />}
      {words && <span>{words}</span>}
      {isKeyed && <Kbd quiet>{hint!}</Kbd>}
      {opens && <ChevronDown className="small" />}
    </button>
  );
  return hint && !isKeyed ? <Tip text={hint} keys={keys}>{button}</Tip> : button;
}
