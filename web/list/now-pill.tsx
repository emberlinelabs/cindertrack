import { ChevronLeft, ChevronRight } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import type { GoalLine } from '../../protocol/goals.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { visible } from '../../protocol/visible.ts';
import { asksPerson, atItSince, isAtWork } from '../crew/state.ts';
import { placeOfChat } from '../crew/where.ts';
import { othersWaiting } from '../frame/goal-steps.ts';
import { addressOf, go } from '../frame/place.ts';
import { projectIn } from '../live/loose.ts';
import { useLists } from '../live/use-store.ts';
import { Behind } from '../parts/behind.tsx';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Over } from '../parts/over.tsx';
import { ProjectName } from '../parts/project-mark.tsx';
import { facts, number, t } from '../words/words.ts';
import { AskHere, canAnswerHere } from './ask-here.tsx';
import { useAsked } from './asked.ts';
import { Words } from './chat-line.tsx';
import { useClock } from './clock.ts';
import { familiesOf, type Family } from './order.ts';
import { stop } from './own.ts';
import { helperSaying, sayingOf } from './saying.ts';
import { goneFor } from './times.ts';
import './now-pill.css';

/** So many at work are told one by one. */
const mostShown = 6;
const mostHelpers = 3;

/** How many chats are at work and how many wait for the person, wherever one is; a press answers them one after the other and shows what the others do. */
export function NowPill(): ReactNode {
  const { chats, goals } = useLists();
  const waiting = othersWaiting(chats, goals, '');
  const atWork = familiesOf({ chats, goals }, Date.now(), null).filter(({ chat, helpers }) => isBusy(chat) || helpers.some(isBusy));
  if (waiting.length + atWork.length === 0) return null;
  const said = facts(atWork.length > 0 && t('now.running', { count: atWork.length }), waiting.length > 0 && t('now.waiting', { count: waiting.length }));
  const button = (
    <button type="button" className="now-pill" aria-label={said}>
      {atWork.length > 0 && <span><Mark state="working" />{number(atWork.length)}</span>}
      {waiting.length > 0 && <span data-asks=""><Mark state="asks" />{number(waiting.length)}</span>}
    </button>
  );
  return (
    <Over kind="dialog" name={said} focus="by-key" button={button} fills>
      {(close) => (
        <div className="now-card" data-first="" tabIndex={-1}>
          {waiting.length > 0 && <Waiting chats={waiting} goals={goals} onGo={close} />}
          {atWork.length > 0 && <Running families={atWork} onGo={close} />}
          <footer><a href={addressOf({ view: 'all' })} onClick={close}>{t('frame.allGoals')}<ChevronRight className="small" /></a></footer>
        </div>
      )}
    </Over>
  );
}

const isBusy = (chat: ChatLine) => isAtWork(chat) && !asksPerson(chat) && chat.archivedAt === null;

/** The one that waits longest lies on top. Once it is answered it goes, and the next one lies there. */
function Waiting({ chats, goals, onGo }: { chats: ChatLine[]; goals: GoalLine[]; onGo: () => void }) {
  const [lookedAt, setLookedAt] = useState<string | null>(null);
  const at = Math.max(0, chats.findIndex(({ id }) => id === lookedAt));
  const chat = chats[at]!;
  const turn = (step: number) => setLookedAt(chats[(at + step + chats.length) % chats.length]!.id);
  return (
    <section aria-label={t('goal.groups.needsYou')}>
      <header>
        <h3>{t('goal.groups.needsYou')}</h3>
        {chats.length > 1 && (
          <span>
            <Button kind="bare" icon={ChevronLeft} hint={t('now.before')} onPress={() => turn(-1)} />
            <small role="status">{t('now.of', { at: at + 1, count: chats.length })}</small>
            <Button kind="bare" icon={ChevronRight} hint={t('now.next')} onPress={() => turn(1)} />
          </span>
        )}
      </header>
      <div className="deck">
        <Wait key={chat.id} chat={chat} goal={goals.find(({ leadChatId, state }) => leadChatId === chat.id && state === 'needs-you')} onGo={onGo} />
        <Behind count={chats.length - 1} />
      </div>
    </section>
  );
}

function Wait({ chat, goal, onGo }: { chat: ChatLine; goal: GoalLine | undefined; onGo: () => void }) {
  const asked = useAsked(chat);
  const { projects } = useLists();
  const isAsking = asksPerson(chat);
  const since = isAsking ? (chat.since ?? chat.changedAt) : (goal?.changedAt ?? chat.changedAt);
  const waited = useClock((now) => goneFor(now - since));
  const project = projectIn(chat.projectId, projects);
  const question = !isAsking ? goal?.question?.text : asked?.ask.kind === 'form' || asked?.ask.kind === 'plan' ? asked.ask.text : asked?.ask.kind === 'question' ? asked.ask.questions[0]?.text : undefined;
  const place = !isAsking && goal ? { view: 'goal' as const, goalId: goal.id } : placeOfChat(chat);
  const canAnswer = isAsking && asked !== null && canAnswerHere(asked.ask);
  return (
    <article>
      <header>
        <Logo of={chat.adapter} />
        <div><a href={addressOf(place)} onClick={onGo}><bdi>{!isAsking && goal ? goal.title : chat.title}</bdi></a><small>{project && <ProjectName of={project} />}<time>{t('flow.waitedFor', { time: waited })}</time></small></div>
      </header>
      {canAnswer ? <AskHere key={asked.askId} chatId={chat.id} title={chat.title} asked={asked} isDue /> : (
        <>
          <p className="asked"><bdi>{question ? visible(question) : t('list.waits')}</bdi></p>
          <span><Button kind="main" label={t(!isAsking && goal ? 'schedule.openGoal' : 'flow.openChat')} onPress={() => { onGo(); go(place); }} /></span>
        </>
      )}
    </article>
  );
}

function Running({ families, onGo }: { families: Family[]; onGo: () => void }) {
  const shown = families.slice(0, mostShown);
  return (
    <section aria-label={t('list.groups.working')}>
      <header><h3>{t('list.groups.working')}</h3><small>{number(families.length)}</small></header>
      <ul>
        {shown.map((family) => {
          const busy = family.helpers.filter(isBusy);
          const line = sayingOf(family.chat, family, undefined);
          return (
            <li key={family.chat.id}>
              <One chat={family.chat} since={family.since} said={line && <Words saying={line} />} canStop={family.chat.state === 'working'} onGo={onGo} />
              {busy.length > 0 && (
                <ul>
                  {busy.slice(0, mostHelpers).map((chat) => {
                    const does = helperSaying(chat, undefined);
                    return <li key={chat.id}><One chat={chat} since={atItSince(chat)} said={does && <Words saying={does} />} canStop={chat.state === 'working'} onGo={onGo} /></li>;
                  })}
                  {busy.length > mostHelpers && <li className="more">{t('flow.more', { count: busy.length - mostHelpers })}</li>}
                </ul>
              )}
            </li>
          );
        })}
        {families.length > shown.length && <li className="more"><a href={addressOf({ view: 'list' })} onClick={onGo}>{t('flow.more', { count: families.length - shown.length })}</a></li>}
      </ul>
    </section>
  );
}

function One({ chat, since, said, canStop, onGo }: { chat: ChatLine; since: number; said: ReactNode; canStop: boolean; onGo: () => void }) {
  const time = useClock((now) => goneFor(now - since));
  return (
    <div className="one">
      <Logo of={chat.adapter} />
      <div><a href={addressOf(placeOfChat(chat))} onClick={onGo}><bdi>{chat.title}</bdi></a><small><Mark state="working" />{said}</small></div>
      <time>{time}</time>
      {canStop && <Button label={t('chat.stop')} name={t('now.stop', { name: chat.title })} onPress={() => stop(chat.id).then(() => {})} />}
    </div>
  );
}
