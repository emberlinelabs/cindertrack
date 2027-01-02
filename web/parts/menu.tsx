import { Check, ChevronLeft, ChevronRight, type LucideIcon } from 'lucide-react';
import { isValidElement, useEffect, useEffectEvent, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactElement, type ReactNode } from 'react';
import { tellFailed } from '../list/way-back.ts';
import { isUnderThumb } from '../frame/width.ts';
import { t } from '../words/words.ts';
import { Over } from './over.tsx';
import './menu.css';

export interface MenuItem {
  label: string;
  /** What helps to choose: a key, a price, a path. */
  fact?: string;
  /** What it is for, in a sentence or more: under the label, cut after two lines and whole in a tip. */
  about?: string;
  icon?: LucideIcon | ReactElement;
  /** Quieter before the label: what tells it from another one of the same name. */
  before?: string;
  /** Said in a tip and to a screen reader: a whole path. */
  whole?: string;
  /** It is there whatever is looked for, and is none of what is found. */
  stays?: boolean;
  /** Set on every item of a choice: the one that holds has a tick, in the place of its drawing or, where that is a mark of its own, at the end. */
  on?: boolean;
  danger?: boolean;
  /** Why it cannot be pressed now: under the label, for a sentence has no room beside it, and no `fact` stands then. It stays where it is and can be reached. */
  off?: string | false | undefined;
  /** Its words are written in this `font-family`, to choose a font by. */
  font?: string;
  /** A promise that fails is told to the person, as with a button. */
  onPress?: () => unknown;
  /** Pressed, it shows these instead, under its name, which leads back. */
  items?: (MenuItem | 'line')[];
  /** Pressed, it shows these below itself. They are looked through with all the others, also while they are folded. */
  folded?: MenuItem[];
}

const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll('đ', 'd').replaceAll('Đ', 'D').toLowerCase();

/** Without the lines that stand at an end or beside another one. */
const tidy = (items: (MenuItem | 'line')[]) => items.filter((item, index, all) => item !== 'line' || (index > 0 && all[index - 1] !== 'line' && all.slice(index).some((one) => one !== 'line')));

/** Long enough that a fast hand asks once a word, not once a letter. */
const pause = 120;

/** What the core finds for the words in the field. The last answer stands until the next one is there. */
function useLooked(wanted: string, look: Look | undefined): { items: MenuItem[]; isLooking: boolean } {
  const [found, setFound] = useState<{ of: string; items: MenuItem[] }>({ of: '', items: [] });
  const ask = useEffectEvent((text: string) => look?.(text) ?? Promise.resolve([]));
  useEffect(() => {
    let isMeant = true;
    const take = (items: MenuItem[]) => { if (isMeant) setFound({ of: wanted, items }); };
    if (!wanted) return take([]);
    const timer = setTimeout(() => ask(wanted).then(take, () => take([])), pause);
    return () => {
      isMeant = false;
      clearTimeout(timer);
    };
  }, [wanted]);
  return { items: wanted ? found.items : [], isLooking: look !== undefined && found.of !== wanted };
}

type Look = (text: string) => Promise<MenuItem[]>;

/** What stands in a menu, for one that opens in another way than from a button. */
export function Items({ items: first, find, look, close }: { items: (MenuItem | 'line')[]; find: false | string; look?: Look | undefined; close: () => void }) {
  /** The lines that led in, one for each step, and where each of them stood. */
  const [way, setWay] = useState<{ item: MenuItem; at: number }[]>([]);
  const inside = way.at(-1)?.item;
  const items = inside?.items ?? first;
  const back = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLElement>(null);
  /** Which line gets the focus once the next step is drawn: the first, and on the way back the one that led in. */
  const next = useRef(0);
  const goBack = () => {
    next.current = way.at(-1)!.at;
    setWay(way.slice(0, -1));
  };
  useEffect(() => {
    if (back.current) box.current = back.current.parentElement;
    box.current?.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(.back)')[next.current]?.focus();
  }, [way]);
  const [wanted, setWanted] = useState('');
  const looked = useLooked(wanted.trim(), look);
  const words = plain(wanted).split(/\s+/).filter(Boolean);
  const [isUnfolded, setUnfolded] = useState(false);
  const all = items.flatMap((item) => (item === 'line' || !item.folded ? [item] : words.length > 0 ? item.folded : [item, ...(isUnfolded ? item.folded : [])]) as (MenuItem | 'line')[]);
  const shown = tidy([...all.filter((item) => item === 'line' || item.stays || words.every((word) => plain(`${item.before ?? ''} ${item.label} ${item.fact ?? ''} ${item.about ?? ''}`).includes(word))), 'line', ...looked.items]);
  const hasLead = inside !== undefined || items.some((item) => item !== 'line' && (item.icon || item.on !== undefined));
  const choose = (item: MenuItem) => {
    if (item.off) return;
    if (item.items) {
      next.current = 0;
      return setWay([...way, { item, at: shown.filter((one) => one !== 'line').indexOf(item) }]);
    }
    if (item.folded) return setUnfolded(!isUnfolded);
    close();
    void Promise.resolve(item.onPress?.()).catch(tellFailed);
  };
  // Enter before the answer means the first of that answer, not of the one before it.
  const [isWaiting, setWaiting] = useState(false);
  const chooseFirst = useEffectEvent(() => {
    const first = shown.find((item): item is MenuItem => item !== 'line' && !item.stays);
    if (first) choose(first);
  });
  useEffect(() => {
    if (!isWaiting || looked.isLooking) return;
    setWaiting(false);
    chooseFirst();
  }, [isWaiting, looked.isLooking]);
  const toMouse = (event: PointerEvent<HTMLElement>) => { if ((!find || inside) && event.pointerType === 'mouse') event.currentTarget.focus({ preventScroll: true }); };
  const count = new Map<string, number>();
  /** Two lines may say the same, as two subagents with one task do. */
  const keyOf = ({ before, label, fact, whole }: MenuItem) => {
    const said = `${before} ${label} ${fact} ${whole}`;
    count.set(said, (count.get(said) ?? 0) + 1);
    return `${said} ${count.get(said)}`;
  };
  const list = shown.map((item, index) => {
    if (item === 'line') return <hr key={`line ${index}`} aria-hidden="true" />;
    const { icon: Icon } = item;
    return (
      <button
        key={keyOf(item)} type="button" tabIndex={-1} role={item.on === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.on} aria-expanded={item.folded && isUnfolded} aria-haspopup={item.items && 'menu'} title={item.whole}
        data-danger={item.danger || undefined} aria-disabled={Boolean(item.off) || undefined} data-first={!find && index === 0 ? '' : undefined} onClick={() => choose(item)}
        onPointerMove={toMouse}
      >
        {hasLead && <span className="lead">{isValidElement(Icon) ? Icon : item.on ? <Check /> : Icon ? <Icon /> : null}</span>}
        {item.before && <small className="before" dir="auto">{item.before}</small>}
        {item.about || item.off ? <span className="told"><bdi>{item.label}</bdi>{item.about && <small title={item.about}><bdi>{item.about}</bdi></small>}{item.off && <small>{item.off}</small>}</span> : <bdi style={item.font ? { fontFamily: item.font } : undefined}>{item.label}{item.items && '…'}</bdi>}
        {!item.off && item.fact && <small>{item.fact}</small>}
        {item.on && isValidElement(Icon) && <Check />}
        {item.folded && <ChevronRight className="small" />}
      </button>
    );
  });
  if (!find || inside) return (
    <>
      {inside && (
        <button ref={back} type="button" className="back" tabIndex={-1} role="menuitem" aria-label={`${t('frame.back')}: ${inside.label}`} onClick={goBack} onPointerMove={toMouse}>
          <span className="lead"><ChevronLeft className="small" /></span><bdi>{inside.label}</bdi>
        </button>
      )}
      {list}
    </>
  );
  return (
    <>
      <input
        type="search" data-first="" aria-label={find} placeholder={find} value={wanted} autoComplete="off" spellCheck={false}
        onChange={(event) => {
          setWanted(event.target.value);
          setWaiting(false);
        }}
        onKeyDown={(event) => {
          if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
          // The focus goes back to the button, which would hear the rest of this key and open again.
          event.preventDefault();
          setWaiting(true);
        }}
      />
      <div role="menu" aria-label={t('frame.found')}>{list}</div>
      {!shown.some((item) => item !== 'line' && !item.stays) && !looked.isLooking && <p>{t('frame.nothingFound')}</p>}
    </>
  );
}

const steps: Record<string, (at: number, count: number) => number> = {
  ArrowDown: (at, count) => (at + 1) % count,
  ArrowUp: (at, count) => (at < 1 ? count : at) - 1,
  Home: () => 0,
  End: (_, count) => count - 1,
};

export function move(event: KeyboardEvent<HTMLElement>, find: boolean): void {
  const all = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^="menuitem"]')];
  const at = all.indexOf(document.activeElement as HTMLElement);
  const inField = event.target instanceof HTMLInputElement;
  const isRtl = document.documentElement.dir === 'rtl';
  if (!inField && event.key === (isRtl ? 'ArrowRight' : 'ArrowLeft')) return event.currentTarget.querySelector<HTMLElement>('.back')?.click();
  if (!inField && event.key === (isRtl ? 'ArrowLeft' : 'ArrowRight')) return void (all[at]?.hasAttribute('aria-haspopup') && all[at].click());
  const step = steps[event.key];
  let next: HTMLElement | null | undefined;
  if (step && !(inField && (event.key === 'Home' || event.key === 'End'))) {
    if (find && at === 0 && event.key === 'ArrowUp') next = event.currentTarget.querySelector('input');
    else next = all[step(at, all.length)];
  } else if (!inField && event.key.length === 1 && event.key !== ' ' && !event.metaKey && !event.ctrlKey) {
    // A letter goes on to the next item that begins with it, or back into the field.
    if (find) event.currentTarget.querySelector('input')?.focus();
    else next = [...all.slice(at + 1), ...all.slice(0, at + 1)].find((item) => plain(item.querySelector('bdi')!.textContent).startsWith(plain(event.key)));
  }
  if (!next) return;
  event.preventDefault();
  next.focus();
}

interface MenuProps {
  button: ReactNode;
  items: (MenuItem | 'line')[];
  /** Puts a field above them, for more than ten; a text says what can be found with it. */
  find?: boolean | string;
  /** Finds more for the words in that field than there is in `items`. */
  look?: Look;
}

/** Acts, or one of many. */
export function Menu({ button, items, find = false, look }: MenuProps) {
  const field = find === true ? t('frame.find') : find;
  return (
    <Over
      button={button} kind={field ? 'dialog' : 'menu'} name={field || undefined} focus={field && !isUnderThumb() ? 'always' : 'by-key'}
      onKeyDown={(event) => move(event, Boolean(field))}
    >
      {(close) => <Items items={items} find={field} look={look} close={close} />}
    </Over>
  );
}
