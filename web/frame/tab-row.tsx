import { AppWindow, ChartArea, Plus, RotateCcw, Smartphone, SquareTerminal, Workflow, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, type MouseEvent, type ReactNode, type WheelEvent } from 'react';
import { SimulatorThereSchema } from '../../protocol/browser.ts';
import type { ShellLine } from '../../protocol/shells.ts';
import { useLayout } from '../layouts/layout.ts';
import { tabsOf } from '../layouts/places.ts';
import { act } from '../live/act.ts';
import { useAnswer } from '../live/answers.ts';
import { useGuest } from '../live/guest.ts';
import { useOverSsh } from '../live/machines.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import '../parts/goes-on.css';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { showOpen } from '../parts/open-in-sight.ts';
import { Tip } from '../parts/tip.tsx';
import { SurfaceTabs } from '../surfaces/mention.tsx';
import { useShells } from '../shells/shells-here.ts';
import { t } from '../words/words.ts';
import { placeOfPage, type Page, type Tab } from './areas.ts';
import { useTurn } from './in-focus.ts';
import { keyFact, keyOf } from './keys.ts';
import { closeTab, isSame, openTab, useClosedTabs, useOpenTabs, type OpenTab } from './open-tabs.ts';
import { pieceOf } from './pieces.tsx';
import { addressOf, type PanelView, type Place } from './place.ts';

const nameOf = (tab: Tab): string => (tab === 'goals' ? t('goal.one') : t(`frame.${tab}`));

/** A mouse has a wheel for up and down only, and nothing here goes up or down. */
const alongRow = ({ currentTarget: row, deltaX, deltaY }: WheelEvent) => {
  if (!deltaX) row.scrollLeft += getComputedStyle(row).direction === 'rtl' ? -deltaY : deltaY;
};

/** The pages of the panel: those that are always there, those that were opened, and "+" for more. */
export function TabRow({ place, chatId, tab }: { place: Place; chatId: string; tab: Page }) {
  const ofLayout = tabsOf[useLayout()];
  // Before the chat is there it has no goals, and each tool of the project has its tab.
  const always: readonly Tab[] = projectOfNew(chatId) === null ? ofLayout : ['changes', 'files', 'terminal'];
  const opened = useOpenTabs(chatId);
  const { goals, surfaces } = useLists();
  const hasOwn = useChat(chatId)?.ownGoal !== undefined;
  const count = goals.filter((goal) => goal.leadChatId === chatId && goal.state !== 'dropped').length + (hasOwn ? 1 : 0);
  // The browser is one page, whatever file a link brought to it.
  const now: OpenTab | null = tab === 'goals' || tab === 'surface' ? null : { view: tab, ...('path' in place && place.path && tab !== 'browser' && { path: place.path }) };
  const current = now && opened.find((one) => isSame(one, now));
  // Led there by an address: it has its tab like one that was opened with "+".
  const isNew = now !== null && !always.includes(now.view) && (!current || (now.view === 'agent' && now.path !== current.path));
  useEffect(() => { if (isNew) openTab(chatId, now); }, [isNew, chatId, now?.view, now?.path]);

  const turnTo = useTurn(chatId);
  const showSurface = (surfaceId: string) => turnTo({ view: 'surface', surfaceId });
  const link = (to: Place, isCurrent: boolean, children: ReactNode) => (
    <a
      href={addressOf(to)} aria-current={isCurrent ? 'page' : undefined}
      onClick={(event: MouseEvent) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        turnTo(to);
      }}
    >
      {children}
    </a>
  );
  const close = (one: OpenTab, forGood = false) => {
    closeTab(chatId, one, { forGood });
    // The one beside it, as in any row of tabs.
    if (one !== current) return;
    const at = opened.indexOf(one);
    const next = opened[at + 1] ?? opened[at - 1];
    turnTo(next ? { ...next, chatId } : placeOfPage({ tab: always.includes(one.view) ? one.view : always[0]! }, chatId));
  };
  const leave = () => {
    const last = opened.at(-1);
    turnTo(last ? { ...last, chatId } : placeOfPage({ tab: always[0]! }, chatId));
  };
  const row = useRef<HTMLElement>(null);
  const open = place.view === 'surface' ? place.surfaceId : `${tab} ${now?.path}`;
  // Looks once at the start too, and again when the panel gets narrower or is shown, or a name gets its letters late.
  useEffect(() => {
    const watch = new ResizeObserver(() => showOpen(row.current!));
    for (const one of [row.current!, ...row.current!.children]) watch.observe(one);
    return () => watch.disconnect();
  }, [open, opened.length, surfaces.length]);
  return (
    <>
      <nav ref={row} className="tabs goes-on" aria-label={t('frame.panel')} onWheel={alongRow}>
        {always.map((one) => <span key={one}>{link(placeOfPage({ tab: one }, chatId), one === tab && !current, <>{nameOf(one)}{one === 'goals' && count > 0 && <span>{count}</span>}</>)}</span>)}
        {opened.map((one) => {
          const tab = { onClose: () => close(one), link: (name: ReactNode) => link({ ...one, chatId }, one === current, name) };
          const key = `${one.view} ${one.path}`;
          if (one.view === 'terminal' && one.path) return <ShellTab key={key} chatId={chatId} id={one.path} onGone={() => close(one, true)} {...tab} />;
          // Which subagent it is says the page itself.
          if (one.view === 'agent') return <OpenedTab key={one.view} name={nameOf(one.view)} {...tab} />;
          return <OpenedTab key={key} name={one.path?.split('/').at(-1) ?? nameOf(one.view)} path={one.path} {...tab} />;
        })}
        <SurfaceTabs chatId={chatId} now={place.view === 'surface' ? place.surfaceId : null} onShow={showSurface} onLeave={leave} />
      </nav>
      <OpenMore chatId={chatId} inRow={[...always, ...opened.map(({ view }) => view)]} onOpen={(one) => { openTab(chatId, one); turnTo({ ...one, chatId }); }} onShow={showSurface} />
    </>
  );
}

interface OpenedProps { name: string; path?: string; link: (name: ReactNode) => ReactNode; onClose: () => void }

function OpenedTab({ name, path, link, onClose }: OpenedProps) {
  const text = <bdi>{name}</bdi>;
  return (
    <span data-opened="" onAuxClick={(event) => { if (event.button === 1) onClose(); }}>
      {link(path ? <Tip text={path}>{text}</Tip> : text)}
      <button type="button" aria-label={t('frame.closeTab', { name })} onClick={onClose}><X /></button>
    </span>
  );
}

/** Has the name of its shell, which the person can change; once the shell is closed its tab goes too. */
function ShellTab({ id, chatId, onGone, ...tab }: { id: string; chatId: string; onGone: () => void } & Pick<OpenedProps, 'link' | 'onClose'>) {
  const shells = useShells(chatId);
  const shell = shells?.find((one) => one.id === id);
  const isGone = shells !== null && !shell;
  useEffect(() => { if (isGone) onGone(); }, [isGone]);
  return <OpenedTab name={shell?.name ?? t('frame.terminal')} {...tab} />;
}

const single: [PanelView, LucideIcon][] = [['browser', AppWindow], ['simulator', Smartphone]];
/** What the chat itself has done and used, each with a key. */
const ofTheChat = [['flow', Workflow], ['stats', ChartArea]] as const;

interface MoreProps { chatId: string; /** What has its tab already. */ inRow: Tab[]; onOpen: (tab: OpenTab) => void; onShow: (surfaceId: string) => void }

/** The shells are asked for only where a terminal was closed: without its shell it cannot come back. */
function OpenMore(props: MoreProps) {
  const closed = useClosedTabs(props.chatId);
  return closed.some(({ view }) => view === 'terminal') ? <OpenMoreKnowing {...props} /> : <OpenMoreMenu {...props} shells={null} />;
}
const OpenMoreKnowing = (props: MoreProps) => <OpenMoreMenu {...props} shells={useShells(props.chatId)} />;

function OpenMoreMenu({ chatId, inRow, onOpen, onShow, shells }: MoreProps & { shells: ShellLine[] | null }) {
  const closed = useClosedTabs(chatId).filter(({ view, path }) => view !== 'terminal' || shells?.some(({ id }) => id === path));
  const surfaces = useLists().surfaces.flatMap(({ id, chatId: its, closedAt }) => (its === chatId && closedAt !== null ? [{ id, at: closedAt }] : [])).sort((a, b) => b.at - a.at);
  const projectId = useChat(chatId)?.projectId;
  const { value: simulator } = useAnswer(SimulatorThereSchema, '/api/simulator/there');
  const guest = useGuest();
  // Both would show this computer.
  const overSsh = useOverSsh(chatId) !== null;
  if (!projectId) return null;
  const newShell = async () => {
    const { id } = await askCore<ShellLine>('/api/shells', { method: 'POST', body: { projectId, chatId } });
    onOpen({ view: 'terminal', path: id });
    // The window of a shell takes the keys only where nothing else has them.
    (document.activeElement as HTMLElement | null)?.blur();
  };
  const files = async (text: string): Promise<MenuItem[]> => {
    const { hits } = await askCore<{ hits: { path: string; kind: 'file' | 'folder' }[] }>(wayTo({ projectId, chatId }, 'files/names', { find: text }));
    return hits.filter(({ kind }) => kind === 'file').slice(0, 20).map(({ path }) => ({ label: path.split('/').at(-1)!, fact: path.split('/').slice(0, -1).join('/'), onPress: () => onOpen({ view: 'files', path }) }));
  };
  // Whatever was closed last: a page, or a screen an agent made.
  const [tab, screen] = [closed[0], surfaces[0]];
  const reopen = async () => {
    if (!screen || (tab && tab.at > screen.at)) return tab && onOpen({ view: tab.view, ...(tab.path && { path: tab.path }) });
    await act({ type: 'surface-close', surfaceId: screen.id, closed: false });
    onShow(screen.id);
  };
  return (
    <span className="open-more">
      <Menu
        button={<Button icon={Plus} hint={t('frame.openMore')} />} find={t('frame.fileByName')} look={files}
        items={[
          ...(guest?.terminal === false ? [] : [{ label: t('frame.newTerminal'), icon: SquareTerminal, onPress: newShell }]),
          ...single.filter(([view]) => !overSsh && (view !== 'simulator' || simulator?.there) && !inRow.includes(view)).map(([view, icon]) => ({ label: nameOf(view), icon, onPress: () => onOpen({ view }) })),
          'line',
          ...ofTheChat.filter(([view]) => !inRow.includes(view)).map(([view, icon]) => ({ label: nameOf(view), icon, ...keyFact(keyOf(`frame.${view}`)), onPress: () => onOpen({ view }) })),
          { label: t('frame.reopenTab'), icon: RotateCcw, off: tab || screen ? undefined : t('frame.noneClosed'), onPress: reopen },
        ]}
      />
    </span>
  );
}
