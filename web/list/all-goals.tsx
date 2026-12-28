import type { GoalLine } from '../../protocol/goals.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { visible } from '../../protocol/visible.ts';
import { askersByGoal } from '../crew/state.ts';
import { addressOf } from '../frame/place.ts';
import { decidedFirst, groupOfOwn } from '../goals/facts.ts';
import { OwnFacts, OwnMark } from '../goals/own-goal.tsx';
import { projectIn, projectName } from '../live/loose.ts';
import { useLists, useOlder } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fold } from '../parts/fold.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { ProjectName, type Marked } from '../parts/project-mark.tsx';
import { LandAll, pressable } from '../goals/land-all.tsx';
import { courseOf } from '../goals/goal-line.tsx';
import { useNames } from '../goals/names.ts';
import { act } from '../live/act.ts';
import { machineOf } from '../../protocol/machines.ts';
import { Row } from '../parts/row.tsx';
import { t, type WordKey } from '../words/words.ts';
import { useClock } from './clock.ts';
import { isAsleep } from './order.ts';
import { useRemembered } from './remembered.ts';
import { ago, goneFor } from './times.ts';
import { tellFailed } from './way-back.ts';
import './all-goals.css';

const groups: { name: WordKey; mark: MarkState; states: GoalLine['state'][]; /** Only those that landed without the person, and that they have not seen. */ isAlone?: true }[] = [
  { name: 'goal.groups.needsYou', mark: 'asks', states: ['needs-you'] },
  { name: 'goal.landedAlone', mark: 'done', states: ['done'], isAlone: true },
  { name: 'goal.groups.ready', mark: 'ready', states: ['ready'] },
  { name: 'goal.groups.working', mark: 'working', states: ['working', 'landing'] },
  { name: 'goal.groups.done', mark: 'done', states: ['done'] },
];

function Goal({ goal, asker, mark, name, project, chat }: { goal: GoalLine; asker: ChatLine | undefined; mark: MarkState; name: string; project: Marked | undefined; chat: string | undefined }) {
  const since = useClock((now) => (mark === 'done' ? ago(goal.changedAt, now) : goneFor(now - (mark === 'working' ? (goal.since ?? goal.startedAt) : goal.changedAt))));
  const course = courseOf(goal, useNames());
  return (
    <Row
      lead={<Mark state={mark} label={name} />} name={goal.title} href={addressOf({ view: 'goal', goalId: goal.id })} end={<time>{since}</time>}
      under={<>{project && <ProjectName of={project} />}{chat && <bdi>{chat}</bdi>}{course && <span>{course}</span>}{goal.state === 'needs-you' && goal.question && <bdi className="asked">{visible(goal.question.text)}</bdi>}{goal.state === 'ready' && goal.decidedAlone !== undefined && <span>{t('goal.decidedAlone', { count: goal.decidedAlone })}</span>}{asker && <bdi className="asked">{t('crew.asksYouToo', { name: asker.title })}</bdi>}</>}
    />
  );
}

/** A goal the agent of a chat keeps by itself: it has no page, so it leads to the chat. */
const Own = ({ chat, project }: { chat: ChatLine; project: Marked | undefined }) => (
  <Row lead={<OwnMark chat={chat} />} name={chat.ownGoal!.text} href={addressOf({ view: 'chat', chatId: chat.id })} under={<>{project && <ProjectName of={project} />}<bdi>{chat.title}</bdi><OwnFacts chat={chat} /></>} />
);

/** The goals of every chat: who waits longest first, what is done folded away. Those of a sleeping or archived chat are left out, as it is. */
export function AllGoals() {
  const { goals, chats, projects } = useLists();
  const [isOpen, setOpen] = useRemembered('goals.done', false);
  // The open ones are here from the beginning; of those that are over so many are asked for with this page that a few are told as what they are, and not as "2+".
  const older = useOlder({ of: 'goals', projectId: null }, goals.filter(({ state }) => state === 'done').length < 20);
  const chatOf = new Map(chats.map((chat) => [chat.id, chat]));
  const askers = askersByGoal(chats);
  const isHere = (chat: ChatLine) => chat.archivedAt === null && !isAsleep(chat, Date.now());
  const shown = goals.filter((goal) => {
    const chat = chatOf.get(goal.leadChatId);
    return !chat || goal.landedAlone || isHere(chat);
  });
  const owns = Map.groupBy(chats.filter((chat) => chat.ownGoal && isHere(chat)), ({ ownGoal }) => `goal.groups.${groupOfOwn(ownGoal!)}`);
  const rows = groups.map(({ states, ...group }) => ({ ...group, own: owns.get(group.name) ?? [], goals: shown.filter(({ id, state, landedAlone }) => (askers.has(id) ? group.mark === 'asks' : states.includes(state) && (state !== 'done' || Boolean(landedAlone) === Boolean(group.isAlone)))).sort((a, b) => (group.mark === 'asks' ? a.changedAt - b.changedAt : (group.mark === 'ready' && decidedFirst(a, b)) || b.changedAt - a.changedAt)) }));
  if (rows.every((group) => group.goals.length + group.own.length === 0)) return <p className="all-goals-none">{t('goal.none')}</p>;
  return (
    <div className="all-goals">
      {rows.map(({ name, mark, isAlone, goals: mine, own }) => {
        const count = mine.length + own.length;
        if (count === 0) return null;
        const list = [...own.map((chat) => <Own key={chat.id} chat={chat} project={projectIn(chat.projectId, projects)} />), ...mine.map((goal) => (
          <Goal key={goal.id} goal={goal} asker={askers.get(goal.id)} mark={mark} name={t(name)} project={projectIn(goal.projectId, projects)} chat={chatOf.get(goal.leadChatId)?.title} />
        ))];
        return mark === 'done' && !isAlone ? <Fold key={name} name={t(name)} sum={`${count}${older.state === 'all' ? '' : '+'}`} open={isOpen} onOpen={setOpen}>
            {list}
            {older.state !== 'all' && <Button kind="bare" label={t('list.showOlder')} busy={older.state === 'loading' && t('list.loading')} onPress={older.ask} />}
          </Fold> : (
          <section key={name} aria-label={t(name)} data-mark={mark}>
            <header>
              <h2>{t(name)} <span>{count}</span></h2>
              {mark === 'ready' && [...Map.groupBy(mine, ({ projectId }) => projectId)].filter(([projectId, its]) => machineOf(projectId) === null && pressable(its).length > 1).map(([projectId, its], _, all) => (
                <LandAll key={projectId} goals={its} project={all.length > 1 || its.length < mine.length ? projectName(projectId, projects) : undefined} />
              ))}
              {isAlone && <Button label={t('goal.allSeen')} onPress={async () => void (await Promise.all(mine.map(({ id }) => act({ type: 'goal-seen', goalId: id }))).catch(tellFailed))} />}
            </header>
            {list}
          </section>
        );
      })}
    </div>
  );
}
