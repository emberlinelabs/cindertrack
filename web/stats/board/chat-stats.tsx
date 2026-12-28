import { useDeferredValue, useState, type ReactNode } from 'react';
import { PlanSchema } from '../../../protocol/services.ts';
import { ChatStatsSchema, StatsSchema, type ChatStats as Said } from '../../../protocol/stats.ts';
import { toldAs } from '../../crew/told-as.ts';
import { effortWord } from '../../chat/models.ts';
import { useKept } from '../../frame/kept.ts';
import { addressOf } from '../../frame/place.ts';
import { Panel } from '../../frame/shell.tsx';
import { ModelName } from '../../goals/names.ts';
import { useClock } from '../../list/clock.ts';
import { useAnswer } from '../../live/answers.ts';
import { useAsked } from '../../live/use-asked.ts';
import { useChat, useLists } from '../../live/use-store.ts';
import { Nothing } from '../../panels/head.tsx';
import { Button } from '../../parts/button.tsx';
import { Choice } from '../../parts/choice.tsx';
import { Logo } from '../../parts/logo.tsx';
import { Notice } from '../../parts/notice.tsx';
import { facts, moment, number, share, short, t } from '../../words/words.ts';
import { resetOf } from '../fresh-plan.ts';
import { partOf } from '../numbers.ts';
import { nameOf, periodOf, type Wish } from '../periods.ts';
import { PeriodChoice } from '../period-choice.tsx';
import { useSame } from '../use-same.ts';
import { UsedTable, type UsedRow } from '../used-table.tsx';
import { Board, HowCounted } from './board.tsx';
import { Figures } from './figures.tsx';
import { textOf, valueOf } from './measures.ts';
import '../stats.css';

const minute = 60_000;

/** The page of the panel: what the open chat has used, or its project. */
export function ChatStats({ chatId }: { chatId: string }) {
  const [of, setOf] = useKept<'chat' | 'project'>(`stats of ${chatId}`, 'chat');
  const projectId = useChat(chatId)?.projectId;
  const which = <Choice name={t('stats.of')} value={of} options={(['chat', 'project'] as const).map((value) => ({ value, label: t(value === 'chat' ? 'stats.thisChat' : 'stats.thisProject') }))} onChange={setOf} />;
  return <Panel tab="stats"><div className="stats stats-beside">{of === 'project' && projectId ? <OfProject projectId={projectId} chatId={chatId} which={which} /> : <OfChat chatId={chatId} which={which} />}</div></Panel>;
}

function Failed({ why, again }: { why: Error; again: () => void }) {
  return <Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('stats.failed', { why: why.message })}</Notice>;
}

function OfProject({ projectId, chatId, which }: { projectId: string; chatId: string; which: ReactNode }) {
  const [wish, setWish] = useKept<Wish>(`stats beside wish ${chatId}`, { unit: 'month', back: 0 });
  const [typed, setTyped] = useState('');
  const find = useDeferredValue(typed.trim());
  const now = useClock((at) => Math.floor(at / minute)) * minute;
  const name = useLists().projects.find(({ id }) => id === projectId)?.name ?? '';
  const { value: plan } = useAnswer(PlanSchema, '/api/plan');
  // The same week as on the page of all of it.
  const period = periodOf(wish, now, resetOf(plan?.agents ?? []));
  const query = { from: period.from, to: period.to, project: projectId };
  const { value, error, again } = useSame(`${projectId} ${period.from} ${period.to}`, useAsked(StatsSchema, `/api/stats?${new URLSearchParams({ ...query, ...(find && { find }) })}`, wish.back === 0 ? now : 0));
  const when = nameOf(wish, period);
  return (
    <>
      <header><h2><bdi>{name}</bdi></h2>{which}<PeriodChoice wish={wish} period={period} units={['week', 'month', 'quarter', 'all']} onChange={setWish} /></header>
      {error && <Failed why={error} again={again} />}
      {!value ? !error && <p className="stats-note">{t('stats.loading')}</p>
        : value.total.turns === 0 ? <p className="stats-note">{t('stats.none', { when })}</p>
        : <Board chatId={chatId} stats={value} unit={wish.unit} period={period} query={query} now={now} typed={typed} onType={setTyped} />}
    </>
  );
}

function OfChat({ chatId, which }: { chatId: string; which: ReactNode }) {
  const chat = useChat(chatId);
  const { chats, projects } = useLists();
  // Again when a turn of it or of a helper is over, and once a minute while one is not.
  const mine = chats.filter(({ id, parentChatId }) => id === chatId || parentChatId === chatId);
  const isAtWork = mine.some(({ state }) => state === 'working' || state === 'asking');
  const step = useClock((now) => (isAtWork ? Math.floor(now / minute) : 0));
  const { value, error, again } = useAsked(ChatStatsSchema, `/api/chats/${encodeURIComponent(chatId)}/stats`, `${mine.map(({ id, state }) => id + state).join(' ')} ${step}`);
  const project = projects.find(({ id }) => id === value?.projectId)?.name;
  return (
    <>
      <header>
        <h2><bdi>{chat?.title ?? value?.title}</bdi></h2>{which}
        {value && <p>{facts(project, moment(value.at))}{value.model && <>{t('state.comma')}<ModelName adapter={value.adapter} model={value.model} /></>}</p>}
      </header>
      {error && <Failed why={error} again={again} />}
      {!value ? !error && <p className="stats-note">{t('stats.loading')}</p> : value.turns.length === 0 && value.total.turns === 0 ? <Nothing name={t('stats.noTurns')} /> : <Turns said={value} />}
    </>
  );
}

function Turns({ said: { total, own, helpers, takenBack, turns } }: { said: Said }) {
  const last = turns.length;
  const nameOfTurn = ({ asked, byApp, helper, how }: Said['turns'][number]) => {
    if (helper !== null) return helper;
    // What the app told the agent is no wish of the person, and stands in English.
    const told = byApp ? toldAs({ from: 'app', text: asked! })?.line : asked;
    return told || t(how === 'running' ? 'flow.how.running' : 'flow.byApp');
  };
  const rows = turns.map((turn, at): UsedRow => ({
    key: `${turn.chatId} ${turn.id}`, name: nameOfTurn(turn), href: addressOf({ view: 'chat', chatId: turn.chatId, itemId: turn.id }),
    under: <>{turn.helper !== null && <Logo of={turn.adapter} />}{facts(number(at + 1), moment(turn.at), turn.helper !== null && t('stats.helperTurn'), turn.how === 'running' ? t('flow.how.running') : (turn.how === 'failed' || turn.how === 'lost') && t(`flow.how.${turn.how}`))}{turn.model && <>{t('state.comma')}<ModelName adapter={turn.adapter} model={turn.model} /></>}{turn.effort && <>{t('state.comma')}{effortWord(turn.effort)}</>}</>,
    sum: { share: turn.tokens > 0 ? turn.share : null, byKey: turn.byKey ? { turns: 1, tokens: turn.tokens, price: turn.price } : null, time: turn.time, price: turn.price, turns: 1, input: turn.tokens - turn.output, cacheRead: 0, cacheWritten: 0, output: turn.output },
  })).reverse();
  return (
    <div className="board">
      {total.share !== null && <p className="stats-main">{t('stats.ofPlan', { share: partOf(total.share) })}</p>}
      {(helpers.share ?? 0) > 0 && <p className="stats-note">{t('stats.whoHere', { own: partOf(own.share ?? 0), helpers: partOf(helpers.share ?? 0) })}</p>}
      <Figures figures={[
        { of: 'time', name: t('stats.figures.time'), value: textOf('time', total.time), under: t('stats.acrossTurns', { count: total.turns }), course: turns.map(({ time }) => time) },
        { of: 'price', name: t('stats.figures.price'), value: textOf('price', total.price), under: total.price === null ? t('stats.noPriceShort') : t('stats.listPrice'), course: turns.map(({ price }) => price) },
        { of: 'tokens', name: t('stats.figures.tokens'), value: textOf('tokens', valueOf('tokens', total)), under: total.output > 0 ? t('stats.output', { tokens: textOf('tokens', total.output) }) : null, course: turns.map(({ tokens }) => tokens) },
        { of: 'turns', name: t('stats.figures.turns'), value: number(total.turns), under: turns[0] ? t('stats.since', { time: moment(turns[0].at) }) : null, course: [] },
      ]} />
      <section>
        <h2>{t('stats.figures.turns')} <small>{number(last)}</small></h2>
        <UsedTable name={t('stats.figures.turns')} rows={rows} most={30} inOrder without={['turns']} />
        {takenBack.turns > 0 && <p className="stats-note">{t('stats.takenBack', { count: takenBack.turns, tokens: short(takenBack.tokens) })}</p>}
        {total.cold > 0 && total.lost.share !== null && <p className="stats-note">{t('stats.cold', { count: total.cold, known: total.cold + total.warm, share: total.lost.share > 0 ? partOf(total.lost.share) : share(0) })}</p>}
      </section>
      <HowCounted />
    </div>
  );
}
