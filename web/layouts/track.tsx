import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import type { GoalLine } from '../../protocol/goals.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { askersByGoal } from '../crew/state.ts';
import { BrandMark } from '../frame/brand.tsx';
import { useDevice } from '../frame/device.ts';
import { goalBeside, goalsInOrder } from '../frame/goal-steps.ts';
import { useKey } from '../frame/keys.ts';
import { addressOf, go, goUp } from '../frame/place.ts';
import { useIsLow } from '../frame/width.ts';
import { goalsOfChat, sizeOf, type Group } from '../goals/facts.ts';
import { GoalRow } from '../goals/goal-line.tsx';
import { LandAll, pressable } from '../goals/land-all.tsx';
import { isAtOwn, OwnGoalRow } from '../goals/own-goal.tsx';
import { useAsked } from '../live/use-asked.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fuse } from '../parts/fuse.tsx';
import { Mark } from '../parts/mark.tsx';
import { Piece } from '../frame/pieces.tsx';
import { share, t } from '../words/words.ts';
import './track.css';

/** The stops in the order a goal travels; everywhere else what waits longest for the person comes first. */
const stops = ['working', 'needsYou', 'ready', 'done'] as const;
const marks = { working: 'working', needsYou: 'asks', ready: 'ready', done: 'done' } as const;
/** So many of a stop are seen, and of what is done none; the rest is a press away. */
const atFirst = { working: 2, needsYou: 2, ready: 2, done: 0 };

const SpentSchema = z.object({ used: z.number().nullable(), cap: z.number().nullable() });

/** The line over the talk: the head of the chat stands on it, its goals hang from it. */
export function Track({ chatId, openId, isPhone, head }: { chatId: string; openId: string | null; isPhone: boolean; head: (at: HTMLElement | null) => void }) {
  const { goals, chats } = useLists();
  const chat = chats.find(({ id }) => id === chatId);
  const groups = goalsOfChat(goals, chatId, askersByGoal(chats), chat?.ownGoal);
  const isLow = useIsLow();
  const [wasFolded, setFolded] = useDevice('goals-folded', false);
  // A phone has only their names anyway.
  const isFolded = wasFolded && !isPhone;
  const isSmall = isPhone || isLow || openId !== null || isFolded;
  useKey('H', () => (isPhone || groups.length === 0 ? false : setFolded(!isFolded)));
  const { value: spent } = useAsked(SpentSchema, isSmall || groups.every((group) => group.goals.length === 0) ? null : `/api/chats/${encodeURIComponent(chatId)}/goals`, String(goals.length));
  return (
    <>
      <section className="track" data-small={isSmall || undefined} data-folded={isFolded || undefined} data-open={openId !== null || undefined} data-bare={groups.length === 0 || undefined} aria-label={t('goal.ofChat')}>
        <BrandMark />
        <div className="track-head" ref={head} />
        {groups.length > 0 && (
          <ol className="track-stops">
            {stops.flatMap((name) => groups.filter((group) => group.name === name)).map((group) => (
              <Stop key={group.name} group={group} chat={chat} chatId={chatId} openId={openId} isSmall={isSmall} isFolded={isFolded} isPhone={isPhone}>
                {group.name === 'done' && !isSmall && spent?.used != null && <p className="track-spent">{spent.cap === null ? t('goal.share', { share: share(spent.used) }) : t('goal.stopsAt', { share: share(spent.used), cap: share(spent.cap) })}</p>}
              </Stop>
            ))}
          </ol>
        )}
        {groups.length > 0 && !isPhone && <div className="track-fold"><Button kind="bare" icon={isFolded ? ChevronDown : ChevronUp} hint={t(isFolded ? 'frame.showGoals' : 'frame.hideGoals')} onPress={() => setFolded(!isFolded)} /></div>}
        {openId && <><i className="line-to" aria-hidden /><i className="line-down" aria-hidden /></>}
      </section>
      {!isPhone && chat?.state === 'working' && <Fuse working down />}
    </>
  );
}

function Stop({ group, chat, chatId, openId, isSmall, isFolded, isPhone, children }: { group: Group; chat: ChatLine | undefined; chatId: string; openId: string | null; isSmall: boolean; isFolded: boolean; isPhone: boolean; children: React.ReactNode }) {
  const { name, goals, own } = group;
  const first = goals[0];
  /** Nothing hangs here but the agent's own goal, and nobody is at it. */
  const rests = name === 'working' && !first && !(chat && isAtOwn(chat));
  const [most, setMost] = useState(atFirst[name]);
  const rest = isSmall ? 0 : sizeOf(group) - most;
  const canLandAll = name === 'ready' && !isSmall && pressable(goals).length > 1;
  const words = <><span className="stop-name">{t(`goal.groups.${name}`)}</span> <span className="stop-count">{sizeOf(group)}</span>{isFolded && name === 'needsYou' && first && <> <bdi className="stop-asks">{first.title}</bdi></>}</>;
  return (
    <li className="track-stop" data-group={name} data-here={goals.some(({ id }) => id === openId) || undefined}>
      {name === 'working' && !rests && <Fuse working />}
      <Mark state={rests ? 'queued' : marks[name]} />
      <h2>{isPhone || first ? <a href={addressOf(isPhone || !first ? { view: 'goals', chatId } : { view: 'goal', goalId: first.id })}>{words}</a> : words}</h2>
      {isSmall ? name === 'needsYou' && !isPhone && !isFolded && first && <Small goal={first} /> : most > 0 && <ul>{own && chat && <OwnGoalRow chat={chat} />}{goals.slice(0, own ? most - 1 : most).map((goal) => <GoalRow key={goal.id} goal={goal} leads={name === 'needsYou' && goal === first} />)}</ul>}
      {(rest > 0 || canLandAll) && (
        <div className="stop-foot">
          {canLandAll && <LandAll goals={goals} />}
          {rest > 0 && <Button kind="bare" label={t('goal.more', { count: rest })} onPress={() => setMost(sizeOf(group))} />}
        </div>
      )}
      {children}
    </li>
  );
}

/** What waits for the person is a press away also while they look at another goal. */
const Small = ({ goal }: { goal: GoalLine }) => <><bdi className="stop-asks">{goal.title}</bdi><Button label={t('compare.answer')} onPress={() => go({ view: 'goal', goalId: goal.id })} /></>;

/** One goal at the end of the line, in the place of the talk. */
export function GoalOnTrack({ goalId, chatId }: { goalId: string; chatId: string }) {
  const { goals } = useLists();
  const open = goalsInOrder(goals, chatId);
  const next = goalBeside(open, goalId, 1);
  const state = open.find(({ id }) => id === goalId)?.state;
  const alike = open.filter((goal) => goal.state === state);
  return (
    <div className="goal-on-track">
      <nav>
        <Button kind="bare" icon={ChevronLeft} label={t('frame.chat')} onPress={() => goUp({ view: 'chat', chatId })} />
        {alike.length > 1 && <span>{t(state === 'needs-you' ? 'frame.placeAsks' : state === 'working' ? 'frame.placeWorking' : 'frame.placeReady', { index: alike.findIndex(({ id }) => id === goalId) + 1, count: alike.length })}</span>}
        {next && next.id !== goalId && <Button icon={ChevronRight} hint={next.title} onPress={() => go({ view: 'goal', goalId: next.id })} />}
      </nav>
      <Piece is="GoalBody" goalId={goalId} />
    </div>
  );
}
