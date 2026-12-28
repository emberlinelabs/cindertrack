import { ExternalLink } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import type { SurfaceBody } from '../../protocol/surfaces.ts';
import { leadsTo } from '../chat/links.ts';
import { onWorn, wornNow } from '../frame/look.ts';
import { here } from '../live/here.ts';
import { useOnScreen } from '../live/on-screen.ts';
import type { SurfaceNow } from '../live/surfaces.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { bridgeTo } from './bridge.ts';
import './page.css';
import { forBrowser } from '../live/key.ts';

const colours = [
  'low', 'ground', 'raised', 'lift', 'over', 'line', 'line-strong', 'edge', 'ink', 'soft', 'faint', 'fire', 'fire-text', 'on-fire', 'plus', 'minus', 'plus-row', 'minus-row', 'code-key', 'code-val', 'code-num', 'code-fn', 'code-type', 'series-1', 'series-2', 'series-3', 'series-4',
];
const others = ['face-app', 'face-talk', 'face-code', 'size-small', 'size-app', 'size-read', 'size-head', 'size-title', 'corner', 'corner-box', 'space-4', 'space-8', 'space-12', 'space-16', 'space-24', 'ease-out', 'quick', 'open'];

/** Our names with what they are right now, so that a page can look at home, also on a canvas. */
function tokensNow(frame: Element): Record<string, string> {
  const root = getComputedStyle(document.documentElement);
  const probe = frame.parentElement!.appendChild(document.createElement('i'));
  probe.hidden = true;
  const { look } = wornNow();
  const isNight = look === 'night' || (look === 'computer' && matchMedia('(prefers-color-scheme: dark)').matches);
  const tokens: Record<string, string> = { 'color-scheme': isNight ? 'dark' : 'light' };
  for (const name of colours) {
    // The ground of a page is that of the area it stands in.
    probe.style.color = `var(--${name === 'ground' ? 'surface-ground' : name})`;
    tokens[`--${name}`] = getComputedStyle(probe).color;
  }
  for (const name of others) tokens[`--${name}`] = root.getPropertyValue(`--${name}`).trim();
  probe.remove();
  return tokens;
}

/**
 * Some browsers have one process for the app and for the page in it: there a page that hangs takes the window along, and nobody is left to stop it.
 * So a page that is seen writes down once a second that it is open, and takes that away when it goes. A note that is old and still there when the
 * page is to be opened again was left by a window that hung with it.
 */
const noteOf = (page: string) => `cindertrack.page-open.${page}`;
const isOld = 5000;
const notes = {
  hasHung(page: string): boolean { try { const at = Number(localStorage.getItem(noteOf(page))); return at > 0 && Date.now() - at > isOld; } catch { return false; } },
  write(page: string): void { try { localStorage.setItem(noteOf(page), String(Date.now())); } catch { /* Forbidden: then nobody is warned the next time. */ } },
  drop(page: string): void { try { localStorage.removeItem(noteOf(page)); } catch { /* As above. */ } },
};

/** `left`: its own script led the frame to another address. */
type Why = 'stopped' | 'flooded' | 'hungBefore' | 'left';
/** Pages share a process. A browser ends one that hangs only some seconds after its last page has gone, and a new page before that would hang with it. */
const clearsIn = 15_000;

/**
 * A page an agent wrote, in a frame that has nobody's origin: no cookie, no storage, no network, no way out of its frame. It is heard through the
 * bridge only.
 */
export function PageFrame({ surfaceId, now, isGrowing, agent, isOff, onTell, onRun }: {
  surfaceId: string; now: SurfaceNow & { body: Extract<SurfaceBody, { kind: 'page' }> }; isGrowing: boolean; agent: string; isOff: boolean;
  onTell(name: string, values: Record<string, unknown>): void; onRun(id: string): void;
}) {
  const { address, height, waiting } = now.body;
  // A new line brings the same page under a new address. The one that is open works on, with all that was done in it.
  const version = isGrowing ? address : String(now.version);
  const [open, setOpen] = useState({ version, address });
  /** The page before the eyes. The next one is loaded behind it, so that nothing flashes. */
  const [seen, setSeen] = useState('');
  if (open.version !== version) setOpen({ version, address });
  const id = `${surfaceId} ${now.version}`;
  const [lost, setLost] = useState<Why | null>(() => (notes.hasHung(id) ? 'hungBefore' : null));
  const [leads, setLeads] = useState<string | null>(null);
  const [lostOf, setLostOf] = useState(version);
  if (lostOf !== version) {
    setLostOf(version);
    setLost(null);
    setLeads(null);
  }
  if (lost) {
    return (
      <Notice level="trouble" answers={<Reopen why={lost} onPress={() => { notes.drop(id); setOpen({ version, address }); setLost(null); }} />}>
        {t(`surface.${lost}`)}
      </Notice>
    );
  }
  const lose = (why: Why) => {
    setLost(why);
    setSeen('');
    setLeads(null);
  };
  return (
    <div className="surface-page" style={{ '--height': height === undefined ? undefined : `${height}px` } as object}>
      {[...new Set([seen, open.address])].filter(Boolean).map((one) => (
        <Framed
          key={one} {...{ now, agent, onTell, onRun }} isOff={isOff || one !== open.address} address={one} note={id} isBehind={seen !== '' && one !== seen}
          onSet={(path, value) => here().store.surfaces.fill(surfaceId, path, value)} onLost={lose} onLead={setLeads} onReady={() => setSeen((before) => before || one)} onWhole={() => setSeen(one)}
        />
      ))}
      {leads !== null && <Leads key={leads} address={leads} onClose={() => setLeads(null)} />}
      {seen === '' && <div role={isOff ? undefined : 'status'}>{waiting ? waiting.map((line) => <p key={line} dir="auto">{line}</p>) : <p>{t('surface.pageWaits')}</p>}</div>}
    </div>
  );
}

/** Where a link of the page leads, whole: its address may carry away what the page shows. Only a press out here, where no page reaches, goes there. */
function Leads({ address, onClose }: { address: string; onClose: () => void }) {
  const to = leadsTo(address);
  return (
    <div className="leads">
      <Notice level="info" onClose={onClose}>
        {t(to ? 'surface.leads' : 'surface.leadsNowhere')} <bdi dir="ltr">{to?.href ?? address}</bdi>
        {to && <a className="surface-away" href={to.href} target="_blank" rel="noopener noreferrer" onClick={onClose}><span>{t('ask.openPage', { host: to.host })}</span><ExternalLink aria-hidden className="small" /></a>}
      </Notice>
    </div>
  );
}

function Reopen({ why, onPress }: { why: Why; onPress: () => void }) {
  const [isClear, setClear] = useState(why === 'hungBefore' || why === 'left');
  useEffect(() => {
    if (isClear) return;
    const timer = setTimeout(() => setClear(true), clearsIn);
    return () => clearTimeout(timer);
  }, [isClear]);
  return <Button label={t(why === 'hungBefore' ? 'surface.openAnyway' : 'surface.openPage')} busy={!isClear && t('surface.clearing')} onPress={onPress} />;
}

function Framed({ address, now, agent, isOff, isBehind, note, onTell, onRun, onLead, onLost, onSet, onReady, onWhole }: {
  address: string; now: SurfaceNow; agent: string; isOff: boolean; isBehind: boolean; note: string;
  onTell(name: string, values: Record<string, unknown>): void; onRun(id: string): void; onLead(address: string): void; onSet(path: string, value: unknown): void; onLost(why: Why): void;
  /** Its first word was heard. */
  onReady(): void;
  /** All of it is there, in our colours. */
  onWhole(): void;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const bridge = useRef<ReturnType<typeof bridgeTo>>(null);
  const [isReady, setReady] = useState(false);
  const isLoaded = useRef(false);
  // Once: another ticket would load the page anew, and what was done in it would be gone.
  const [shown] = useState(() => forBrowser(address));
  const actions = now.bindings.filter(({ path }) => path === null).map(({ id, label, state, ran }) => ({ id, label, state, said: ran?.said }));
  const give = useEffectEvent(() => bridge.current?.data(now.data, actions));
  const events = { onTell: useEffectEvent(onTell), onRun: useEffectEvent(onRun), onLead: useEffectEvent(onLead), onLost: useEffectEvent(onLost), onSet: useEffectEvent(onSet), onReady: useEffectEvent(onReady), onWhole: useEffectEvent(onWhole) };
  const isOnScreen = useOnScreen();
  const isSeen = useEffectEvent(() => isOnScreen && document.visibilityState === 'visible');

  useEffect(() => {
    const its = bridgeTo({
      frame: frame.current!, isSeen,
      onReady() {
        setReady(true);
        its.look(tokensNow(frame.current!));
        give();
        events.onReady();
      },
      onSet: (path, value) => events.onSet(path, value),
      onTell: (name, values) => events.onTell(name, values),
      onRun: (id) => events.onRun(id),
      onLead: (address) => events.onLead(address),
      onBeat: () => notes.write(note),
      onLost: (why) => events.onLost(why),
      onAnswer: () => { if (isLoaded.current) events.onWhole(); },
    });
    bridge.current = its;
    const ends = new AbortController();
    const look = () => its.look(tokensNow(frame.current!));
    matchMedia('(prefers-color-scheme: dark)').addEventListener('change', look, { signal: ends.signal });
    const quiet = onWorn(look);
    // A tab in the back may be put away without a word, and that is no page's fault.
    document.addEventListener('visibilitychange', () => (isSeen() ? notes.write(note) : notes.drop(note)), { signal: ends.signal });
    addEventListener('pagehide', () => notes.drop(note), { signal: ends.signal });
    return () => {
      notes.drop(note);
      ends.abort();
      quiet();
      its.close();
    };
  }, []);
  useEffect(() => (isOnScreen ? notes.write(note) : notes.drop(note)), [isOnScreen]);
  const known = JSON.stringify(actions);
  useEffect(() => { if (isReady) give(); }, [isReady, now.data, known]);

  return (
    <iframe
      ref={frame} src={shown} sandbox="allow-scripts" allow="" referrerPolicy="no-referrer" title={t('surface.page', { agent })} inert={isOff || isBehind} data-behind={isBehind || undefined}
      onLoad={() => { if (isLoaded.current) return onLost('left'); isLoaded.current = true; bridge.current?.ask(); }}
    />
  );
}
