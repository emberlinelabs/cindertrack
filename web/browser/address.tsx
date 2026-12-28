import { Clock, Server } from 'lucide-react';
import { useEffect, useId, useRef, useState, type ReactNode, type Ref } from 'react';
import type { Listening } from '../../protocol/shells.ts';
import { useDevice } from '../frame/device.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { t } from '../words/words.ts';
import { short } from './sizes.ts';
import './address.css';

export interface Offer {
  address: string;
  /** What runs there; left out: one was there before. */
  program?: string;
}
const mostRecent = 8;

/** A file as the browser opens it. A path that is not whole begins in the folder the chat works in. */
export const addressOfFile = (path: string, folder: string): string =>
  new URL(`file://${(path.startsWith('/') ? path : `${folder}/${path}`).split('/').map(encodeURIComponent).join('/')}`).href;

/** Where one was with this project on this device, the last first. */
export function useRecent(projectId: string): [string[], (address: string) => void] {
  const [recent, setRecent] = useDevice<string[]>(`addresses.${projectId}`, []);
  return [recent, (address) => setRecent([address, ...recent.filter((one) => one !== address)].slice(0, mostRecent))];
}

/** The project's own servers that run now. Asked for while `wanted`, and again each time it becomes so. */
export function useServers(of: FilesOf, wanted: boolean): Offer[] {
  const { projectId, chatId } = of;
  const [servers, setServers] = useState<Offer[]>([]);
  useEffect(() => {
    if (!wanted) return;
    const over = new AbortController();
    askCore<Listening[]>(wayTo({ projectId, chatId }, 'ports'), { signal: over.signal }).then((all) => setServers(all.map(({ port, program }) => ({ address: `localhost:${port}`, program }))), () => {});
    return () => over.abort();
  }, [projectId, chatId, wanted]);
  return servers;
}

/** The servers first, then where one was; only those with these letters in them. */
export function offersFor(typed: string, servers: Offer[], recent: string[]): Offer[] {
  const words = typed.trim().toLowerCase();
  const others = recent.filter((address) => !servers.some((one) => one.address === short(address))).map((address): Offer => ({ address }));
  return [...servers, ...others].filter(({ address, program = '' }) => `${address} ${program}`.toLowerCase().includes(words)).slice(0, mostRecent);
}

interface AddressProps {
  of: FilesOf;
  /** Where the window is. */
  address: string;
  /** Where one asked to go, until one is there: what could not be opened can be mended. */
  wanted?: string | null;
  recent: string[];
  off: boolean;
  field: Ref<HTMLInputElement>;
  onGo: (address: string) => void;
  /** At its end: loading anew, or stopping. */
  children?: ReactNode;
}

/** Where to go. While one writes, the project's own servers and the last places are offered under it. */
export function Address({ of, address, wanted, recent, off, field, onGo, children }: AddressProps) {
  const [typed, setTyped] = useState<string | null>(null);
  const [at, setAt] = useState(-1);
  const [isClosed, setClosed] = useState(false);
  const isOpen = typed !== null && !isClosed;
  const servers = useServers(of, typed !== null);
  const own = useRef<HTMLInputElement | null>(null);
  const id = useId();
  // As long as nothing was changed, what stands there is where one is and not what one looks for.
  const offers = isOpen ? offersFor(typed === address ? '' : typed, servers, recent) : [];
  const chosen = offers[at];

  const go = (to: string) => {
    if (!to.trim()) return;
    own.current?.blur();
    onGo(to.trim());
  };
  return (
    <form className="address" role="search" onSubmit={(event) => { event.preventDefault(); go(chosen?.address ?? typed ?? wanted ?? address); }}>
      <input
        ref={(it) => {
          own.current = it;
          if (typeof field === 'function') field(it);
          else if (field) field.current = it;
        }}
        type="text" inputMode="url" enterKeyHint="go" role="combobox" aria-label={t('browser.address')} placeholder={t('browser.address')} aria-expanded={offers.length > 0} aria-controls={id} aria-autocomplete="list"
        aria-activedescendant={chosen ? `${id}-${at}` : undefined} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false} dir="ltr" readOnly={off} value={typed ?? wanted ?? short(address)}
        onFocus={(event) => {
          if (off) return;
          setTyped(wanted ?? (address === 'about:blank' ? '' : address));
          setClosed(false);
          setAt(-1);
          const { currentTarget } = event;
          // Safari gives the focus to what is selected: whoever has gone on by then would have the field, and on a phone no buttons beside it.
          requestAnimationFrame(() => { if (document.activeElement === currentTarget) currentTarget.select(); });
        }}
        onBlur={() => setTyped(null)}
        onChange={(event) => {
          setTyped(event.target.value);
          setClosed(false);
          setAt(-1);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step && offers.length > 0) {
            event.preventDefault();
            setAt((at + step + offers.length + (at < 0 && step < 0 ? 1 : 0)) % offers.length);
          }
          if (event.key !== 'Escape') return;
          event.stopPropagation();
          if (offers.length > 0) setClosed(true);
          else own.current?.blur();
        }}
      />
      {children}
      {offers.length > 0 && (
        <ul id={id} role="listbox" aria-label={t('browser.offers')}>
          {offers.map(({ address: to, program }, index) => (
            // The field keeps the focus until the press is over: without it the list would be gone before.
            <li key={to} id={`${id}-${index}`} role="option" aria-selected={index === at} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => go(to)}>
              {program ? <Server /> : <Clock />}
              <bdi dir="ltr">{short(to)}</bdi>
              {program && <small><bdi>{program}</bdi></small>}
            </li>
          ))}
        </ul>
      )}
    </form>
  );
}
