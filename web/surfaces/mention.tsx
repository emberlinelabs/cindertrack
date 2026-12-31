import { ExternalLink, LayoutPanelTop, X } from 'lucide-react';
import type { MouseEvent } from 'react';
import type { SurfaceLine } from '../../protocol/surfaces.ts';
import { desktop } from '../frame/desktop.ts';
import { addressOf, go, usePlace } from '../frame/place.ts';
import { tellFailed } from '../list/way-back.ts';
import { act } from '../live/act.ts';
import { useLists, useSurfaceLine } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Menu, type MenuItem } from '../parts/menu.tsx';
import { Row } from '../parts/row.tsx';
import { moment, t } from '../words/words.ts';
import { agentOf, titleOf } from './names.ts';
import './mention.css';

const isPlain = (event: MouseEvent) => event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
const placeOf = (surfaceId: string) => addressOf({ view: 'surface', surfaceId });

/** Not under a finger: a phone shows a screen whole already. A window of the desktop app from before cannot do it. */
export const hasBrowser = () => matchMedia('(hover: hover)').matches && (!desktop || desktop.openInBrowser !== undefined);
/** In a window of its own it stands within the app all the same, for nothing else keeps an agent's page in (`core/surfaces/routes.ts`). */
export async function openInBrowser(surfaceId: string): Promise<void> {
  const place = addressOf({ view: 'surface', surfaceId, full: true });
  if (desktop) await desktop.openInBrowser?.(place);
  else window.open(place, '_blank', 'noopener,noreferrer');
}

/** In the talk, where an agent put up a screen: a card that opens it. */
export function SurfaceMention({ surfaceId, onOpen }: { surfaceId: string; /** It opens in its place. The link still leads to the panel. */ onOpen?: () => void }) {
  const line = useSurfaceLine(surfaceId);
  const place = usePlace();
  if (!line) return null;
  const isOpen = place.view === 'surface' && place.surfaceId === surfaceId;
  // How it stands comes first: on a phone the end of the line is cut.
  const about = [line.closedAt !== null ? t('surface.closedOnes') : line.version > 1 && t('surface.version', { version: line.version }), t('surface.by', { agent: agentOf(line.madeBy), time: moment(line.changedAt) })];
  return (
    <div className="surface-mention">
      <a href={placeOf(surfaceId)} aria-current={isOpen ? 'page' : undefined} onClick={onOpen && ((event) => { if (isPlain(event)) { event.preventDefault(); onOpen(); } })}>
        <i><LayoutPanelTop aria-hidden /></i>
        <span className="what">
          <bdi>{titleOf(line)}</bdi>
          <small>{line.beingMadeIn ? t('surface.beingMade') : about.filter(Boolean).join(' · ')}</small>
        </span>
        {!isOpen && <span className="go">{t('panel.open')}</span>}
      </a>
      {!line.beingMadeIn && hasBrowser() && <Button icon={ExternalLink} hint={t('browser.onComputer')} onPress={() => openInBrowser(surfaceId)} />}
    </div>
  );
}

const ofChat = (lines: SurfaceLine[], chatId: string) => lines.filter((line) => line.chatId === chatId).sort((a, b) => b.changedAt - a.changedAt);
const mostTabs = 3;

/** For the row of tabs over the panel: the screens of this chat that are open, the last changed first, and the others in a menu. */
export function SurfaceTabs({ chatId, now, onShow, onLeave }: { chatId: string; /** The one the panel shows. */ now: string | null; onShow: (surfaceId: string) => void; /** The one it showed was closed, and no other is open. */ onLeave: () => void }) {
  const lines = ofChat(useLists().surfaces, chatId);
  const open = lines.filter(({ closedAt }) => closedAt === null);
  // The one that is open keeps its place in the row, however long ago it was changed.
  const inRow = new Set([...open.slice(0, mostTabs), ...open.filter(({ id }) => id === now)]);
  const row = [...inRow];
  const rest = lines.filter((line) => !inRow.has(line));
  if (lines.length === 0) return null;
  const close = (id: string) => {
    void act({ type: 'surface-close', surfaceId: id, closed: true }).catch(tellFailed);
    if (id !== now) return;
    const at = row.findIndex((line) => line.id === id);
    const next = row[at + 1] ?? row[at - 1];
    if (next) onShow(next.id);
    else onLeave();
  };
  const items: (MenuItem | 'line')[] = [
    ...rest.map((line) => ({ label: titleOf(line), fact: line.closedAt === null ? moment(line.changedAt) : t('surface.closedOnes'), icon: <Logo of={line.madeBy} />, onPress: () => onShow(line.id) })),
    ...(rest.length > 0 && open.length > 1 ? ['line' as const] : []),
    ...(open.length > 1 ? [{ label: t('surface.closeAll'), icon: X, onPress: () => { for (const { id } of open) void act({ type: 'surface-close', surfaceId: id, closed: true }).catch(tellFailed); } }] : []),
  ];
  return (
    <>
      {row.map((line) => (
        <span key={line.id} data-opened="" onAuxClick={(event) => { if (event.button === 1) close(line.id); }}>
          <a href={placeOf(line.id)} aria-current={line.id === now ? 'page' : undefined} title={titleOf(line)} onClick={(event) => { if (!isPlain(event)) return; event.preventDefault(); onShow(line.id); }}><bdi>{titleOf(line)}</bdi></a>
          <button type="button" aria-label={t('frame.closeTab', { name: titleOf(line) })} onClick={() => close(line.id)}><X /></button>
        </span>
      ))}
      {items.length > 0 && <Menu button={<Button icon={LayoutPanelTop} hint={t('surface.all')} />} items={items} />}
    </>
  );
}

const lineOf = (line: SurfaceLine) => <Row key={line.id} lead={<Logo of={line.madeBy} />} name={line.title} under={<span>{t('surface.by', { agent: agentOf(line.madeBy), time: moment(line.changedAt) })}</span>} href={placeOf(line.id)} />;

/** In a goal: what somebody pinned of the screens that were made for it. */
export function PinnedSurfaces({ goalId }: { goalId: string }) {
  const pinned = useLists().surfaces.filter((line) => line.goalId === goalId && line.pinned && line.closedAt === null);
  return pinned.length > 0 && <section className="surface-pinned"><h3>{t('surface.pinned')}</h3>{pinned.map(lineOf)}</section>;
}
