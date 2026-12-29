import { ChevronDown, ChevronLeft, Maximize2, Minimize2, X } from 'lucide-react';
import { memo, useState, type ReactNode } from 'react';
import { actIn } from '../crew/where.ts';
import { useChat, useGoal, useLists } from '../live/use-store.ts';
import { Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import type { Page, Width } from './areas.ts';
import { goalBeside, goalsInOrder } from './goal-steps.ts';
import { InFocus } from './in-focus.ts';
import { Piece, pieceOf } from './pieces.tsx';
import { addressOf, go, goUp, type Place } from './place.ts';
import { projectOfNew } from '../live/not-yet.ts';
import { OnScreen } from '../live/on-screen.ts';
import { TabRow } from './tab-row.tsx';
import './panel-area.css';

/** A page of the panel: what it shows, and what stays at its foot. `name`: whose they are, where the talk beside it has the same. */
export function Panel({ tab, name, children, foot }: { tab: string; name?: string | undefined; children: ReactNode; foot?: ReactNode }) {
  return (
    <>
      <div className="panel-body" data-tab={tab} role={name && 'region'} aria-label={name}>{children}</div>
      {foot && <footer className="panel-foot" data-tab={tab} role={name && 'group'} aria-label={name}>{foot}</footer>}
    </>
  );
}

interface PanelAreaProps {
  place: Place;
  chatId: string;
  tab: Page;
  width: Width;
  isWide: boolean;
  onWide: (isWide: boolean) => void;
  onClose: () => void;
}

/** So many panels stay as they were left while one is at another chat; a phone has the memory for one. shortcut: one that was left before those is built anew, at the page it was left at; more of them when somebody misses it */
const mostKept = 8;
interface Kept extends Pick<PanelAreaProps, 'chatId' | 'place' | 'tab'> { /** The higher, the later it was looked at. */ turn: number }

/** Those that were there, in their places, as a frame that is moved in the page loads anew. The same list when nothing is different. */
export function withNow(kept: Kept[], chatId: string | null, now: Omit<Kept, 'turn'> | null, most: number): Kept[] {
  const its = kept.find((one) => one.chatId === chatId);
  const last = Math.max(0, ...kept.map(({ turn }) => turn));
  // One that was shut, or has no room now, is only out of sight.
  const isSame = !now || (its?.turn === last && its.tab === now.tab && addressOf(its.place) === addressOf(now.place));
  const next = isSame ? kept
    : its ? kept.map((one) => (one === its ? { ...now, turn: last + 1 } : one))
    : [...kept, { ...now, turn: last + 1 }];
  const turns = next.map(({ turn }) => turn).sort((one, other) => other - one);
  // What stands beside a chat that is not there yet goes on beside the chat it becomes.
  const stays = next.filter((one) => one.chatId === chatId || (one.turn > (turns[most] ?? 0) && projectOfNew(one.chatId) === null));
  return stays.length === next.length ? next : stays;
}

const nothing = () => {};
/** The panel of the open chat, and unseen beside it those of the chats one was at before: untouched, so that each stands there again as it was left. */
export function Panels({ chatId, tab, place, width, ...ofNow }: Omit<PanelAreaProps, 'chatId' | 'tab' | 'place'> & { chatId: string | null; tab: Page | null; place: Place | null }) {
  const [kept, setKept] = useState<Kept[]>([]);
  const now = chatId && tab && place ? { chatId, tab, place } : null;
  const all = withNow(kept, chatId, now, width === 'phone' ? 1 : mostKept);
  if (all !== kept) setKept(all);
  return all.map((one) => {
    const isOnScreen = now !== null && one.chatId === chatId;
    return (
      <OnScreen key={one.chatId} value={isOnScreen}>
        <PanelArea chatId={one.chatId} tab={one.tab} place={one.place} width={width} isHidden={!isOnScreen} {...(isOnScreen ? ofNow : { isWide: false, onWide: nothing, onClose: nothing })} />
      </OnScreen>
    );
  });
}

const PanelArea = memo(function PanelArea({ place, chatId, tab, width, isWide, onWide, onClose, isHidden }: PanelAreaProps & { isHidden: boolean }) {
  const goalId = place.view === 'goal' ? place.goalId : null;
  const hasOwn = useChat(chatId)?.ownGoal !== undefined;
  const hasGoals = useLists().goals.some(({ leadChatId }) => leadChatId === chatId) || hasOwn;
  // On a phone the goals are a page with a name; the other pages of the panel have each other beside them.
  const isPage = width === 'phone' && tab === 'goals';
  const surface = place.view === 'surface' ? <Piece is="SurfaceView" key={place.surfaceId} surfaceId={place.surfaceId} in={place.full ? 'full' : 'panel'} /> : null;
  const agent = place.view === 'agent' ? place : null;
  /** The talk beside it is covered. */
  const isAlone = width !== 'wide' || isWide;
  // There it is a page of its own, and brings its name and the way back along.
  if (surface && width === 'phone') return <aside className="panel" tabIndex={-1} aria-label={t('frame.panel')} hidden={isHidden}>{surface}</aside>;
  return (
    <aside className="panel" tabIndex={-1} aria-label={t('frame.panel')} hidden={isHidden} data-chat={agent && actIn(agent.path) === null ? agent.path : undefined}>
      <header className="bar">
        <span className="on-phone"><Button icon={ChevronLeft} hint={t('frame.back')} onPress={() => goUp(goalId ? { view: 'goals', chatId } : { view: 'chat', chatId })} /></span>
        {isPage ? (
          <h2>{t('frame.goalsOfChat')}</h2>
        ) : (
          <TabRow place={place} chatId={chatId} tab={tab} />
        )}
        <span className="panel-tools on-desk">
          <Button icon={isWide ? Minimize2 : Maximize2} hint={t(isWide ? 'frame.narrow' : 'frame.widen')} on={isWide} onPress={() => onWide(!isWide)} />
          <Button icon={X} hint={t('frame.closePanel')} onPress={onClose} />
        </span>
      </header>
      {tab === 'goals' ? (
        goalId ? <OneGoal goalId={goalId} chatId={chatId} /> : <Panel tab="goals">{hasGoals ? <Piece is="ChatGoals" chatId={chatId} /> : <Nothing name={t('goal.none')} />}</Panel>
      ) : tab === 'agent' ? (
        <InFocus value={isAlone || 'panel'}><Piece is="AgentPage" chatId={chatId} path={agent?.path} itemId={agent?.itemId} isAlone={isAlone} /></InFocus>
      ) : surface ?? (tab !== 'surface' &&
        <Piece is={pieceOf[tab]} chatId={chatId} path={'path' in place ? place.path : undefined} />
      )}
    </aside>
  );
});

/** One goal, with the way back to the others and on to the next. */
function OneGoal({ goalId, chatId }: { goalId: string; chatId: string }) {
  const { goals } = useLists();
  const goal = useGoal(goalId);
  const open = goalsInOrder(goals, chatId);
  const next = goalBeside(open, goalId, 1);
  const alike = open.filter(({ state }) => state === goal?.state);
  const index = alike.findIndex(({ id }) => id === goalId) + 1;
  return (
    <Panel tab="goals" foot={<Piece is="LandBar" goalId={goalId} />}>
      <div className="goal-ways">
        <span className="on-desk"><Button kind="bare" icon={ChevronLeft} label={t('frame.allGoals')} onPress={() => goUp({ view: 'goals', chatId })} /></span>
        {index > 0 && alike.length > 1 && <span className="goal-place">{t(goal!.state === 'needs-you' ? 'frame.placeAsks' : goal!.state === 'working' ? 'frame.placeWorking' : 'frame.placeReady', { index, count: alike.length })}</span>}
        {next && next.id !== goalId && <Button icon={ChevronDown} hint={t('frame.nextGoal')} onPress={() => go({ view: 'goal', goalId: next.id }, { replace: true })} />}
      </div>
      <Piece is="GoalBody" goalId={goalId} />
    </Panel>
  );
}
