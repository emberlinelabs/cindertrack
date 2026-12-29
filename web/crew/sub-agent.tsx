import { CornerLeftUp, Users } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { movedOn, workedIn, type Pause } from '../../protocol/worked.ts';
import { Asks } from '../chat/ask-card.tsx';
import { Clock } from '../chat/clock.tsx';
import { quietAfter } from '../chat/helper-row.tsx';
import { OnlyRead } from '../chat/transcript.tsx';
import { addressOf, go, type Place } from '../frame/place.ts';
import { Panel, Talk } from '../frame/shell.tsx';
import { effortWord } from '../chat/models.ts';
import { useNames } from '../goals/names.ts';
import { useClock } from '../list/clock.ts';
import { stopInBackground } from '../list/own.ts';
import { useChat, useChatRows } from '../live/use-store.ts';
import { Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Menu } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Tip } from '../parts/tip.tsx';
import { AwayNotice, MachineNotice } from '../start/away.tsx';
import { around, duration, facts, t, took } from '../words/words.ts';
import { courseOf, howOf, marks, type Called, type Course } from './course.ts';
import { pathOfAct } from './where.ts';
import { Which } from './which.tsx';
import './crew-line.css';

/**
 * An agent that works for the one of this chat and has no chat of its own: all it did, live, and only to be read. It stands in the place of the
 * talk, or in the panel beside it; `alone`: there, and the talk is covered.
 */
export function SubAgent({ chatId, helperId, itemId, inPanel }: { chatId: string; helperId: string; itemId?: string | undefined; inPanel?: 'beside' | 'alone' }) {
  const chat = useChat(chatId)!;
  const nameOf = useNames();
  const { rows, isLoaded, isComplete, older, isMissed, from = 0, loadOlder } = useChatRows(chatId, false);
  const isBehind = chat.background.some((one) => one.itemId === helperId);
  const course = useMemo(() => courseOf(rows, helperId, isBehind), [rows, helperId, isBehind]);
  // shortcut: one further up is reached through all that lies between, as any row an address names; give the core a way to it once chats of many thousands of rows are common.
  const isFar = course === null && isLoaded && !isComplete;
  useEffect(() => { if (isFar && older === 'idle') loadOlder(200); }, [isFar, older, loadOlder]);

  const { adapter, folder, projectId } = chat;
  const about = useMemo(() => ({ adapter, folder, projectId }), [adapter, folder, projectId]);
  const part = useMemo(() => ({ chatId, row: itemId, opened: { [helperId]: true } }), [chatId, itemId, helperId]);
  const only = useMemo(() => new Set(course?.rows.map((row) => row.itemId)), [course]);

  if (!course && isLoaded && isComplete) {
    if (inPanel) return <Panel tab="agent"><Which chatId={chatId} path={pathOfAct(helperId)} name={t('frame.agent')} /><Nothing name={t('crew.own.gone')}>{t('crew.own.goneWhy')}</Nothing></Panel>;
    return (
      <Talk head={<div className="chat-name"><h1>{t('crew.own.gone')}</h1><p><Up to={{ view: 'chat', chatId }} name={chat.title} /></p></div>}>
        <p className="hollow">{t('crew.own.goneWhy')}</p>
      </Talk>
    );
  }
  const view = { rows: course?.rows ?? [], isLoaded: course !== null, isComplete: isComplete || (course !== null && from <= course.act.firstSeq), older, ...(isMissed && { isMissed }), loadOlder: (most = 200) => loadOlder(most) };
  const read = isFar && older === 'failed' ? <Notice level="trouble">{t('chat.olderFailed')} <Button kind="bare" label={t('state.tryAgain')} onPress={() => loadOlder(200)} /></Notice>
    : <OnlyRead name={`agent ${chatId} ${helperId}`} chat={about} part={part} view={view} />;
  const standing = course && <Standing chat={chat} course={course} />;
  const asks = <Asks chatId={chatId} only={only} />;
  if (inPanel) {
    const its = course?.act.body.act;
    return (
      // What it asks stands under the talk beside it already.
      <Panel tab="agent" name={its?.title} foot={<>{standing}{inPanel === 'alone' && asks}</>}>
        {its && <Which chatId={chatId} path={pathOfAct(helperId)} name={its.title} about={runsOnOf(chat, its, nameOf)} />}
        {read}
      </Panel>
    );
  }
  return <Talk head={course && <Head chat={chat} course={course} />} foot={<><AwayNotice /><MachineNotice beside={chatId} />{standing}{asks}</>}>{read}</Talk>;
}

const runsOnOf = ({ adapter }: ChatLine, { agent, model, effort }: Called['body']['act'], nameOf: ReturnType<typeof useNames>): string =>
  facts(agent, nameOf({ adapter, model: model ?? null }), effort && effortWord(effort));

function Up({ to, name }: { to: Place; name: string }) {
  const [before, after] = around('crew.of', 'name');
  return <a href={addressOf(to)}><CornerLeftUp /><span>{before}<bdi>{name}</bdi>{after}</span></a>;
}

/** Who it is, whom it works for, and the others that were called with it. */
function Head({ chat, course: { act, caller, beside, turn } }: { chat: ChatLine; course: Course }) {
  const nameOf = useNames();
  const { title } = act.body.act;
  const chatId = chat.id;
  const up: Place = caller ? { view: 'helper', chatId, helperId: caller.itemId, itemId: act.itemId } : { view: 'chat', chatId, itemId: act.itemId };
  const markOf = (one: Called) => marks[chat.background.some(({ itemId }) => itemId === one.itemId) ? 'running' : howOf(one, turn)];
  return (
    <>
      <div className="chat-name">
        <Tip text={title}><h1><bdi>{title}</bdi></h1></Tip>
        <p>
          <Up to={up} name={caller?.body.act.title ?? chat.title} />
          <span><Logo of={chat.adapter} /><bdi>{runsOnOf(chat, act.body.act, nameOf)}</bdi></span>
        </p>
      </div>
      {beside.length > 1 && (
        <Menu
          button={<Button kind="bare" icon={Users} hint={t('crew.own.beside')} />}
          find={beside.length > 10}
          // One after the other is no way one would want to walk back.
          items={beside.map((one) => ({ label: one.body.act.title, icon: <Mark state={markOf(one)} />, on: one === act, onPress: () => go({ view: 'helper', chatId, helperId: one.itemId }, { replace: true }) }))}
        />
      )}
    </>
  );
}

/** In the place of the message box: how it stands, and why there is none. */
function Standing({ chat, course: { act, rows, how, turn, isBare } }: { chat: ChatLine; course: Course }) {
  const isLive = how === 'running';
  const background = chat.background.find(({ itemId }) => itemId === act.itemId);
  const waits = isLive && rows.some((row) => row.kind === 'ask' && row.body.state === 'open');
  const isBusy = waits || rows.some((row) => row.kind === 'act' && row.body.state === 'running');
  const lastAt = rows.at(-1)!.at;
  const quiet = useClock((now) => (isLive && !isBusy && now - lastAt > quietAfter ? t('act.quiet', { time: duration(now - lastAt) }) : ''));
  const pauses: readonly Pause[] = turn?.body.slept ?? [];
  const { endedAt } = act.body;
  const lasted = isLive || endedAt === null ? 0 : workedIn(act.at, endedAt, pauses);
  return (
    <div className="crew-line">
      <Mark state={waits ? 'asks' : marks[how]} />
      <p>
        <span role="status">{waits ? t('act.isWaiting') : isLive ? t('crew.works') : t(act.body.state === 'refused' ? 'act.isRefused' : `crew.how.${how}`)}</span>
        {isLive ? !waits && <Clock since={movedOn(act.at, pauses)} /> : lasted >= 1000 && <time>{took(lasted)}</time>}
        {quiet && <span>{quiet}</span>}
        <span>{t(isBare ? 'crew.own.bare' : 'crew.own.noBox')}</span>
      </p>
      {background?.canStop && <Button kind="bare" label={t('chat.stop')} hint={t('act.helperStops')} onPress={() => stopInBackground(chat.id, background.id)} />}
    </div>
  );
}
