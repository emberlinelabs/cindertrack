import { ArrowBigUp, ChevronDown, ChevronLeft, ChevronRight, ChevronUp, Ellipsis, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { tellFailed } from '../list/way-back.ts';
import { Button } from '../parts/button.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import type { HoldName, Holds, OpenTerminal } from './terminal.ts';
import './key-row.css';

const arrows: [key: string, icon: LucideIcon, name: 'up' | 'down' | 'back' | 'forth'][] = [
  ['ArrowUp', ChevronUp, 'up'], ['ArrowDown', ChevronDown, 'down'], ['ArrowLeft', ChevronLeft, 'back'], ['ArrowRight', ChevronRight, 'forth'],
];

const marks = { none: null, next: '1', all: '∞' } as const;

/** The keys a phone's keyboard lacks. One that is down says for how many keys, and is filled the more for it. */
export function KeyRow({ terminal, holds, more }: { terminal: OpenTerminal; holds: Holds; more: (MenuItem | 'line')[] }) {
  const key = (label: ReactNode, press: () => void, name?: string) => (
    // The keyboard of the phone stays: the terminal keeps the focus.
    <button type="button" aria-label={name} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={press}>{label}</button>
  );
  const hold = (name: HoldName, label: ReactNode, word?: string) => {
    const its = holds[name];
    return (
      <button
        type="button" aria-label={word} aria-pressed={its !== 'none'} aria-description={its === 'none' ? undefined : t(`shell.downFor.${its}`)} data-for={its}
        onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => terminal.tap(name)}
      >
        {label}{marks[its] && <small aria-hidden="true">{marks[its]}</small>}
      </button>
    );
  };
  return (
    <div className="key-row" role="toolbar" aria-label={t('shell.keys')}>
      <div>
        {key('Esc', () => terminal.press('Escape'))}
        {key('Tab', () => terminal.press('Tab'))}
        {hold('ctrl', 'Ctrl')}
        {arrows.map(([name, Icon, word]) => <span className="contents" key={name}>{key(<Icon />, () => terminal.press(name), t(`shell.${word}`))}</span>)}
        {'clipboard' in navigator && key(t('shell.paste'), () => void navigator.clipboard.readText().then(terminal.paste, tellFailed))}
        {key('^C', () => terminal.send({ key: 'c', ctrl: true }), 'Ctrl+C')}
        {hold('alt', 'Alt')}
        {hold('shift', <ArrowBigUp />, 'Shift')}
        {key('⇧Tab', () => terminal.send({ key: 'Tab', shift: true }), 'Shift+Tab')}
      </div>
      <Menu button={<Button icon={Ellipsis} hint={t('shell.more')} />} items={more} />
    </div>
  );
}
