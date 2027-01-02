import { ChevronRight } from 'lucide-react';
import type { Goal } from '../../protocol/goals.ts';
import type { BackgroundItem } from '../../protocol/events.ts';
import { effortWord } from '../chat/models.ts';
import { useAsker } from '../crew/helpers.ts';
import { asksPerson, isAtWork, stateOf } from '../crew/state.ts';
import { ownBeside, placeOfChat } from '../crew/where.ts';
import { Own } from '../frame/own.tsx';
import { addressOf } from '../frame/place.ts';
import { useClock } from '../list/clock.ts';
import { goneFor } from '../list/times.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Notice } from '../parts/notice.tsx';
import { PinnedSurfaces } from '../surfaces/mention.tsx';
import { GoalRounds } from '../schedules/goal-rounds.tsx';
import { moneyOf } from '../stats/numbers.ts';
import { share, t } from '../words/words.ts';
import { ApartFiles } from './apart.tsx';
import { ChangedFiles } from './changes.tsx';
import { Decided } from './decided.tsx';
import { GoalMenu } from './goal-menu.tsx';
import { Asker, courseOf, GoalMark, stateName } from './goal-line.tsx';
import { IgnoredFiles } from './ignored.tsx';
import { useNames } from './names.ts';
import { ProofList } from './proof-list.tsx';
import { GoalQuestion } from './question.tsx';
import { useGoalPage } from './use-goal-page.ts';
import './goal-page.css';

type Turn = Goal['turns'][number];

/** Who worked on it. One agent alone has nobody to be told apart from: no mark, no name. Several stand behind one line, open while somebody works. */
function Work({ goal: { turns, leadChatId, id, state, efforts = [] } }: { goal: Goal }) {
  const nameOf = useNames();
  const isGoingOn = state === 'working' || state === 'needs-you';
  const way = <a href={addressOf({ view: 'flow', chatId: leadChatId, path: id })}>{t('flow.name')}</a>;
  const list = <ul>{turns.map((turn) => <Worker key={`${turn.chatId} ${turn.round} ${turn.role}`} turn={turn} isAlone={turns.length === 1} isLead={turn.chatId === leadChatId} isGoingOn={isGoingOn} efforts={turn.chatId === leadChatId && turn.role === 'maker' ? stepsIn(efforts) : null} />)}</ul>;
  return (
    <section className="goal-work">
      <h3>{t('goal.work')}</h3>
      {turns.length === 1 ? <>{list}{way}</> : (
        <details open={isGoingOn}>
          <summary>
            {[...new Set(turns.map(({ adapter }) => adapter))].map((adapter) => <Logo key={adapter} of={adapter} />)}
            <span className="goal-work-who">{[...new Set(turns.map(nameOf))].join(', ')}</span>
            <span>{goneFor(turns.reduce((all, { took }) => all + took, 0))}</span>
            <ChevronRight className="small" />
          </summary>
          {list}{way}
        </details>
      )}
    </section>
  );
}

/** "Low, then Medium": each step once in a row. Null: it did not climb. */
function stepsIn(efforts: NonNullable<Goal['efforts']>): string | null {
  const words = efforts.map(({ effort }) => effort).filter((effort, at, all) => effort !== all[at - 1]).map(effortWord);
  return words.length === 0 ? null : words.reduce((before, after) => t('goal.then', { before, after }));
}

/** `isGoingOn`: the goal is worked on, and so what its agents have called themselves is for it. */
function Worker({ turn, isAlone, isLead, isGoingOn, efforts }: { turn: Turn; isAlone: boolean; isLead: boolean; isGoingOn: boolean; efforts: string | null }) {
  const nameOf = useNames();
  const chat = useChat(turn.chatId);
  const own = isGoingOn && chat ? chat.background.filter(({ kind, itemId }) => kind === 'helper' && itemId !== undefined) : [];
  const who = isAlone ? t('goal.doneHere') : t(`goal.did.${turn.role}`, { agent: nameOf(turn) });
  // How the maker stands says the goal itself; what is over is told by its time.
  const now = chat?.helper && (isAtWork(chat) || asksPerson(chat) || chat.helper.how !== 'done') ? stateOf(chat) : null;
  return <>
    <li title={turn.used === null ? undefined : t('goal.share', { share: share(turn.used) })}>
      {!isAlone && <Logo of={turn.adapter} />}
      <span className="goal-work-who">
        {chat && !isLead ? <a href={addressOf(placeOfChat(chat))}>{who}</a> : who}
        {efforts && <small> {efforts}</small>}
        {chat?.helper && !chat.helper.role && <small> <bdi>{chat.title}</bdi></small>}
      </span>
      {now && <span className="goal-work-now" data-asks={(chat && asksPerson(chat)) || undefined}>{now}</span>}
      <span>{goneFor(turn.took)}</span>
    </li>
    {own.map((one) => <OwnHelper key={one.id} of={turn} one={one} />)}
  </>;
}

/** One an agent called itself, for as long as it works; what is over stands in the flow. */
function OwnHelper({ of: { chatId, adapter }, one: { title, since, itemId } }: { of: Turn; one: BackgroundItem }) {
  const time = useClock((now) => goneFor(now - since));
  return (
    <li>
      <Logo of={adapter} />
      <span className="goal-work-who"><a href={addressOf(ownBeside(chatId, itemId!))}><bdi>{title}</bdi></a></span>
      <span className="goal-work-now">{t('crew.works')}</span>
      <span>{time}</span>
    </li>
  );
}

/** A goal opened: what was asked for, what proves it, what nobody looked at, who did it, and what is different now. */
export function GoalBody({ goalId, inList = false }: { goalId: string; /** It stands among the other goals, so it keeps itself short. */ inList?: boolean }) {
  const { value: goal, error, again } = useGoalPage(goalId);
  const asker = useAsker(goalId);
  const nameOf = useNames();
  const trouble = error && (
    <Notice level="trouble">
      {t('goal.loadFailed', { why: error.message })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} />
    </Notice>
  );
  if (!goal) return <div className="goal-body" aria-busy={!error}>{trouble ?? <p className="goal-loading">{t('goal.loading')}</p>}</div>;
  const { title, state, round, used, paid, wish, turns, byKey } = goal;
  const shown = asker ? 'needs-you' : state;
  const course = courseOf(goal, nameOf);
  return (
    <div className="goal-body">
      <header>
        <GoalMark state={shown} />
        <h2><bdi>{title}</bdi></h2>
        {!inList && <GoalMenu goalId={goalId} />}
        <p>
          <span>{stateName(shown)}{round > 1 && `, ${t('goal.round', { round })}`}</span>
          {course && <span>{course}</span>}
          {used !== null && <span>{t('goal.share', { share: share(used) })}</span>}
          {paid != null && <span>{t('goal.paid', { price: moneyOf(paid) })}</span>}
        </p>
      </header>
      {trouble}
      {asker && !inList && <Asker chat={asker} />}
      {state === 'needs-you' && <GoalQuestion goal={goal} leads />}
      {wish && (
        <section className="goal-wish">
          <h3>{byKey === undefined ? t('goal.wish') : t('goal.wishByKey', { key: byKey })}</h3>
          <blockquote><bdi>{wish}</bdi></blockquote>
        </section>
      )}
      <Own is="GoalLoop" goal={goal} />
      <ProofList goal={goal} />
      <Decided goal={goal} />
      <GoalRounds goal={goal} />
      <PinnedSurfaces goalId={goalId} />
      {turns.length > 0 && <Work goal={goal} />}
      <ChangedFiles goal={goal} />
      <ApartFiles goal={goal} />
      <IgnoredFiles goal={goal} />
    </div>
  );
}
