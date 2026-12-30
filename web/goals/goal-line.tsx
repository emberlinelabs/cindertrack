import { ChevronRight } from 'lucide-react';
import { memo, type MouseEvent, type ReactNode } from 'react';
import type { GoalLine } from '../../protocol/goals.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { ownDoing } from '../chat/own-tools.ts';
import { useAsker } from '../crew/helpers.ts';
import { placeOfChat } from '../crew/where.ts';
import { Piece } from '../frame/pieces.tsx';
import { addressOf, go } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { goneFor } from '../list/times.ts';
import { openGoal } from '../layouts/goal-place.tsx';
import { useGoal } from '../live/use-store.ts';
import { Fuse } from '../parts/fuse.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { lowerFirst, share, t } from '../words/words.ts';
import { knownOf } from './facts.ts';
import { useHasHelpers, useIsLeft, useNames } from './names.ts';
import { GoalQuestion, useAnswered } from './question.tsx';
import './goal-line.css';

const marks = {
  'needs-you': 'asks', working: 'working', ready: 'ready', landing: 'working', done: 'done', dropped: 'queued',
} as const;

export function stateName(state: GoalLine['state']): string {
  switch (state) {
    case 'needs-you': return t('goal.groups.needsYou');
    case 'landing': return t('goal.landing');
    case 'dropped': return t('goal.dropped');
    default: return t(`goal.groups.${state}`);
  }
}
/** What is to come of a goal that is ready, or became of its landing; null: its state says it all. */
export function courseOf({ landsAt, waitsToLand, commitsFirst, adapter, back }: GoalLine, nameOf: ReturnType<typeof useNames>): string | null {
  if (commitsFirst) return t('goal.waits.commit', { agent: nameOf({ adapter, model: null }) });
  if (landsAt !== undefined) return t('goal.waits.soon');
  if (waitsToLand !== undefined) return waitsToLand === 1 ? t('goal.waits.next') : t('goal.waits.after', { count: waitsToLand - 1 });
  return back === 'doing' ? t('goal.back.doing') : back === 'done' ? t('goal.back.done') : null;
}
export const GoalMark = ({ state }: { state: GoalLine['state'] }) => <Mark state={marks[state]} label={stateName(state)} />;

/** Text with one part of it as code: "runs `npm test`". */
function withCode(text: string, code: string): ReactNode {
  const [before, after] = text.split('\u0000');
  return <>{before}<code>{code}</code>{after}</>;
}

/** What goes on in a goal, or what is known of it. */
function Facts({ goal }: { goal: GoalLine }) {
  const hasHelpers = useHasHelpers(goal.leadChatId);
  const nameOf = useNames();
  const [answered] = useAnswered(goal.id);
  const isLeft = useIsLeft(goal);
  const { state, doing } = goal;
  const course = courseOf(goal, nameOf);
  if (course) return <span>{course}</span>;
  if (state === 'ready' || state === 'done') return <span>{knownOf(goal)}</span>;
  if (state === 'landing' && (goal.step === 'wait' || goal.step === 'test')) return <span>{t(`goal.steps.${goal.step}`)}</span>;
  if (state === 'landing' || state === 'dropped') return <span>{stateName(state)}</span>;
  const isAtIt = state === 'working' && doing;
  const mine = state === 'working' && answered?.round === goal.round ? t('goal.youAnswered', { text: answered.text }) : null;
  const what = mine ?? (isLeft ? t('goal.left') : isAtIt ? (doing.kind === 'fold' ? lowerFirst(t('chat.folding')) : ownDoing(doing) ?? withCode(t(`goal.does.${doing.kind === 'other' ? 'unknown' : doing.kind}`, { what: '\u0000' }), doing.text)) : null);
  // What it asks stands under it; who does has to be said only where there are several.
  if (!hasHelpers) return what && <span>{what}</span>;
  return (
    <>
      <Logo of={goal.adapter} />
      <span>{nameOf(goal)} {what ?? (state === 'needs-you' ? t('goal.asks') : null)}</span>
    </>
  );
}

/** How long it has waited or worked; of what is over, its share of the week. */
function End({ goal }: { goal: GoalLine }) {
  const { state, changedAt, since = changedAt, used } = goal;
  const waited = useClock((now) => goneFor(now - since));
  if (state === 'needs-you' || state === 'working') return <>{waited}</>;
  return <>{used === null || state === 'landing' ? null : share(used)}</>;
}

const isPlain = (event: MouseEvent) => event.button === 0 && !(event.metaKey || event.ctrlKey || event.shiftKey || event.altKey);

/** The way to the helper that asks. */
export const Asker = ({ chat }: { chat: ChatLine }) => <p className="goal-asker"><a href={addressOf(placeOfChat(chat))}>{t('crew.answer', { name: chat.title })}</a></p>;

/** A goal in the list of its chat. Pressed, it opens; `children` is what stands in it then. */
export const GoalRow = memo(function GoalRow({ goal, asker, leads, isOpen = false, children }: { goal: GoalLine; /** The helper of it that asks the person. */ asker?: ChatLine | undefined; leads: boolean; isOpen?: boolean; children?: ReactNode }) {
  const { id, state, title, round, leadChatId } = goal;
  const shown = asker ? 'needs-you' : state;
  const isLeft = useIsLeft(goal);
  return (
    <li className="goal-row" data-state={state} data-open={isOpen || undefined}>
      <a
        className="goal-row-line"
        href={addressOf({ view: 'goal', goalId: id })}
        aria-expanded={children === undefined ? undefined : isOpen}
        onClick={(event) => {
          if (!isPlain(event)) return;
          event.preventDefault();
          if (isOpen) go({ view: 'chat', chatId: leadChatId });
          else openGoal(id);
        }}
      >
        <span className="goal-state" aria-hidden>{stateName(shown)}</span>
        <GoalMark state={shown} />
        <bdi className="goal-title">{title}</bdi>
        <span className="goal-facts">{asker && !isOpen ? <span>{t('crew.asksYouToo', { name: asker.title })}</span> : isOpen ? round > 1 && t('goal.round', { round }) : <Facts goal={goal} />}</span>
        <span className="goal-end"><End goal={goal} /></span>
      </a>
      {state === 'needs-you' && !isOpen && <GoalQuestion goal={goal} leads={leads} />}
      {asker && <Asker chat={asker} />}
      {isOpen && <Piece is="GoalMenu" goalId={id} />}
      {isOpen && children}
      {state === 'working' && !isLeft && !isOpen && !asker && <Fuse working />}
    </li>
  );
});

/** Where an agent opened a goal in the talk: one line, which opens it. */
export function GoalMention({ goalId }: { goalId: string }) {
  const goal = useGoal(goalId);
  const asker = useAsker(goalId);
  const waited = useClock((now) => (goal ? goneFor(now - (goal.since ?? goal.changedAt)) : ''));
  // Its line comes a moment after the words of the agent.
  if (!goal) return null;
  const { title } = goal;
  const state = asker ? 'needs-you' : goal.state;
  const isWaiting = state === 'needs-you' || state === 'working';
  return (
    <a
      className="goal-mention"
      data-state={state}
      href={addressOf({ view: 'goal', goalId })}
      onClick={(event) => {
        if (!isPlain(event)) return;
        event.preventDefault();
        openGoal(goalId);
      }}
    >
      <GoalMark state={state} />
      <bdi className="goal-title">{title}</bdi>
      <span className="goal-mention-state" aria-hidden>{stateName(state)}{isWaiting && `, ${waited}`}</span>
      <ChevronRight className="goal-mention-go small" />
    </a>
  );
}
