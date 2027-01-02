import { Check, ChevronDown, ChevronRight, Ellipsis, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { keyWords } from '../frame/keys.ts';
import { Over } from '../parts/over.tsx';
import { facts, t } from '../words/words.ts';
import './pick.css';

export interface Option<T> {
  value: T;
  label: string;
  hint?: ReactNode;
  icon?: LucideIcon;
  isOn: boolean;
  isDanger?: boolean;
}
interface Choices<T> {
  name: string;
  /** What is asked, over the choices. */
  head?: string;
  /** A line stands between them. */
  groups: Option<T>[][];
  /** Rarer ones, which stand behind "More". */
  more?: Option<T>[];
  foot?: ReactNode;
}

/** Arrows go through all lines. */
export function move(event: KeyboardEvent<HTMLElement>): void {
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^=menuitem], .foot button')];
  const at = all.indexOf(document.activeElement as HTMLElement);
  const to = { ArrowDown: at + 1, ArrowUp: at < 0 ? -1 : at - 1, Home: 0, End: all.length - 1 }[event.key];
  if (to === undefined || all.length === 0) return;
  event.preventDefault();
  all.at(to % all.length)!.focus();
}

/** A button that says what is chosen, and the choices with what each means. Where the words have no room, `icon` stands alone. `hotkey` opens it from elsewhere. */
export function Pick<T>({ what, hotkey, now, icon: Icon, isQuiet, isDanger, foot, onPick, ...choices }: Omit<Choices<T>, 'foot'> & {
  /** What opens a dialog from here closes this first, or Safari never opens it again. */ foot?: ReactNode | ((close: () => void) => ReactNode);
  /** What is chosen here, for `list/to-find.ts`. */ what?: 'permission'; hotkey?: string; now: string; icon: LucideIcon; /** Nothing is chosen that has to be said: the drawing stands alone everywhere. */ isQuiet?: boolean; isDanger?: boolean; onPick(value: T): void;
}): ReactNode {
  const { name } = choices;
  return (
    <Over
      kind="dialog" name={name} focus="by-key" onKeyDown={move}
      button={
        <button type="button" className="button pick" data-kind="bare" data-danger={isDanger || undefined} data-quiet={isQuiet || undefined} aria-label={name} title={hotkey ? `${name} (${keyWords(hotkey)})` : isQuiet ? name : undefined} data-hotkey={hotkey} data-what={what}>
          <Icon />
          {/* cut at its own end, whichever way the page runs */}
          <span dir="auto">{now}</span>
          <ChevronDown className="small" />
        </button>
      }
    >
      {(close) => <PickSheet {...choices} foot={typeof foot === 'function' ? foot(close) : foot} onPick={(value) => { close(); onPick(value); }} />}
    </Over>
  );
}

export function PickSheet<T>({ name, head, groups, more = [], foot, onPick }: Choices<T> & { onPick(value: T): void }): ReactNode {
  const [isMore, setMore] = useState(false);
  const list = useRef<HTMLDivElement>(null);
  const all = groups.flat();
  const start = all.find(({ isOn }) => isOn) ?? all[0];
  // The line that was pressed is gone: its first one takes the focus.
  useEffect(() => { if (isMore) list.current!.querySelector<HTMLElement>('[data-more]')!.focus(); }, [isMore]);
  const line = (option: Option<T>, isFirst = false) => {
    const { label, hint, icon: Icon, isOn, isDanger } = option;
    return (
      <button key={label} type="button" role="menuitemradio" aria-checked={isOn} tabIndex={-1} data-danger={isDanger || undefined} data-first={option === start ? '' : undefined} data-more={isFirst ? '' : undefined} onClick={() => onPick(option.value)}>
        {Icon && <Icon />}
        <span className="says"><bdi>{label}</bdi>{hint && <small>{hint}</small>}</span>
        {isOn && <Check />}
      </button>
    );
  };
  return (
    <div className="pick-sheet">
      {head && <p className="head">{head}</p>}
      <div role="menu" aria-label={name} ref={list}>
        {groups.filter((group) => group.length > 0).map((group, at) => <div key={at} role="group">{group.map((option) => line(option))}</div>)}
        {isMore ? more.map((option, at) => line(option, at === 0)) : more.length > 0 && (
          <button type="button" role="menuitem" aria-expanded={false} tabIndex={-1} onClick={() => setMore(true)}>
            <Ellipsis />
            <span className="says"><bdi>{t('box.morePermissions')}</bdi> <small>{facts(...more.map(({ label }) => label))}</small></span>
            <ChevronRight />
          </button>
        )}
      </div>
      {foot && <div className="foot">{foot}</div>}
    </div>
  );
}
