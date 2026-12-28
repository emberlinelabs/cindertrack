import { ChevronDown, ChevronLeft, Maximize2, Minimize2, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { useChat, useGoal, useLists } from '../live/use-store.ts';
import { Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import type { Page, Width } from './areas.ts';
import { goalBeside, goalsInOrder } from './goal-steps.ts';
import { Piece, pieceOf } from './pieces.tsx';
import { go, goUp, type Place } from './place.ts';
import { TabRow } from './tab-row.tsx';
import './panel-area.css';

/** A page of the panel: what it shows, and what stays at its foot. */
export function Panel({ tab, children, foot }: { tab: string; children: ReactNode; foot?: ReactNode }) {
  return (
    <>
      <div className="panel-body" data-tab={tab}>{children}</div>
      {foot && <footer className="panel-foot">{foot}</footer>}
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

export function PanelArea({ place, chatId, tab, width, isWide, onWide, onClose }: PanelAreaProps) {
  const goalId = place.view === 'goal' ? place.goalId : null;
  const hasOwn = useChat(chatId)?.ownGoal !== undefined;
  const hasGoals = useLists().goals.some(({ leadChatId }) => leadChatId === chatId) || hasOwn;
  // On a phone the goals are a page with a name; the other pages of the panel have each other beside them.
  const isPage = width === 'phone' && tab === 'goals';
  const surface = place.view === 'surface' ? <Piece is="SurfaceView" key={place.surfaceId} surfaceId={place.surfaceId} in={place.full ? 'full' : 'panel'} /> : null;
  // There it is a page of its own, and brings its name and the way back along.
  if (surface && width === 'phone') return <aside className="panel" tabIndex={-1} aria-label={t('frame.panel')}>{surface}</aside>;
  return (
    <aside className="panel" tabIndex={-1} aria-label={t('frame.panel')}>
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
      ) : surface ?? (tab !== 'surface' &&
        <Piece is={pieceOf[tab]} chatId={chatId} path={'path' in place ? place.path : undefined} />
      )}
    </aside>
  );
}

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
