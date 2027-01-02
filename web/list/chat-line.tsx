import { Archive, ChevronRight, CircleCheck, Moon, MoreHorizontal, Pin, PinOff, Sun } from 'lucide-react';
import { memo, useEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { ChatLine } from '../../protocol/wire.ts';
import { does, onLine } from '../frame/keys.ts';
import { Piece } from '../frame/pieces.tsx';
import { addressOf, placeNow } from '../frame/place.ts';
import { useWidth } from '../frame/width.ts';
import { asksParent, asksPerson, isUnderWay, markOf, stateOf } from '../crew/state.ts';
import { placeOfChat } from '../crew/where.ts';
import type { Machine } from '../../protocol/machines.ts';
import { useMachineOf } from '../live/machines.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Fuse } from '../parts/fuse.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { hide, showByKey, Tip } from '../parts/tip.tsx';
import { facts as beside, t } from '../words/words.ts';
import { AskHere, canAnswerHere } from './ask-here.tsx';
import { useAsked } from './asked.ts';
import { useClock } from './clock.ts';
import type { RunsOnProps } from './helper-look.tsx';
import { isMarking, mark, useIsMarked } from './marked.ts';
import { familiesOf, isAsleep, type Crew, type Family } from './order.ts';
import { archive, helpersAtWork, pin, sleep } from './own.ts';
import type { MenuPage } from './pages-of.ts';
import { RowWork } from './row-work.tsx';
import { askSaying, helperSaying, sayingOf, type Saying } from './saying.ts';
import { Swipe } from './swipe.tsx';
import { ago, clockOf, endsSoon, goneFor, warmFor, warmthOf } from './times.ts';
import './chat-line.css';

export type LineFacts = Pick<Family, 'heat' | 'since' | 'goals' | 'helpersAsking' | 'helpersWorking'> & { crew?: Crew | undefined };
export interface ChatRowProps {
  chatId: string;
  /** Left out for a helper, which speaks for itself alone. */
  facts?: LineFacts;
  /** Its name, without its mark: that of the agent leads the line already. Left out where the heading says it. */
  project?: string;
  isOn: boolean;
  isHelper?: boolean;
  isLastHelper?: boolean;
  /** Whether its helpers stand under it. Left out: it has none, or they have another way to be opened. */
  isOpen?: boolean | undefined;
  onFold?: (isOpen: boolean) => void;
  /** A limit of the plan holds it; until when, null when nobody knows. */
  heldUntil?: number | null;
  /** Its button is the one that stands out: one in a view. */
  isDue?: boolean;
}

/** So far a finger that rests may move; less than what makes it a swipe. */
const trembles = 8;

/** Around the line of a helper: resting on it tells what it runs on. */
export function HelperTip({ children, ...its }: RunsOnProps & { children: ReactNode }) {
  const [box] = useState(() => document.createElement('div'));
  return <Tip text={box}>{children}{createPortal(<Piece is="HelperRunsOn" {...its} />, box)}</Tip>;
}

/** `tip`: what was cut of its words, whole for whoever rests on them. It is the key too, so that an open one goes with its question. */
export const Words = ({ saying, className, tip = '' }: { saying: Saying; className?: string; tip?: string | undefined }) => (
  <em className={className} data-asks={saying.asks}><bdi>{saying.before}{saying.code !== undefined && <code>{saying.code}</code>}{saying.words !== undefined && <Tip key={tip} text={tip}><bdi className="words">{saying.words}</bdi></Tip>}{saying.after}</bdi></em>
);

function When({ chat, heat, since }: { chat: ChatLine } & Pick<LineFacts, 'heat' | 'since'>) {
  const kind = chat.archivedAt !== null ? 'gone' : heat === 'needs' || heat === 'working' ? 'since' : heat === 'warm' ? 'left' : 'gone';
  const text = useClock((now) => {
    if (chat.archivedAt === null && chat.sleepsUntil !== null && chat.sleepsUntil > now) return t('list.wakes', { time: clockOf(chat.sleepsUntil, now) });
    if (kind === 'since') return goneFor(now - since);
    return kind === 'left' && chat.warmUntil! > now ? warmFor(chat, now) : ago(chat.archivedAt ?? chat.changedAt, now);
  });
  const isLoud = useClock((now) => kind === 'left' && endsSoon(chat, now));
  if (kind !== 'left') return <time>{text}</time>;
  // "left" for itself, so that a layout can leave it to the heading.
  const [before = '', after = ''] = t('state.warm', { time: '\u0000' }).split('\u0000');
  return <time data-soon={isLoud || undefined}><span className="left">{before}</span>{text}<span className="left">{after}</span></time>;
}

/** In steps of half a percent: no line is drawn again for what nobody can see. */
function Cord({ chat, isWorking }: { chat: ChatLine; isWorking: boolean }) {
  const left = useClock((now) => Math.round(warmthOf(chat, now) * 200) / 200);
  return isWorking || left > 0 ? <Fuse left={left} working={isWorking} /> : null;
}

function Line({ chat, facts, project, isOn, isHelper = false, isLastHelper = false, isOpen, onFold, isDue = false, heldUntil, machine }: Omit<ChatRowProps, 'chatId'> & { chat: ChatLine; machine: Machine | null }) {
  const asked = useAsked(chat);
  const [page, setPage] = useState<MenuPage | null>(null);
  const line = useRef<HTMLDivElement>(null);
  const press = useRef<{ timer?: ReturnType<typeof setTimeout>; isDown: boolean; isLong: boolean; x: number; y: number }>({ isDown: false, isLong: false, x: 0, y: 0 });
  const [isHeld, setHeld] = useState(false);
  const isMarked = useIsMarked(chat.id);
  const isPhone = useWidth() === 'phone';

  const mine: LineFacts = facts ?? familiesOf({ chats: [chat], goals: [] }, Date.now(), null)[0] ?? { heat: 'older', since: chat.changedAt, goals: { asking: 0, ready: 0, working: 0 }, helpersAsking: 0, helpersWorking: 0 };
  // What it does stands beside its mark already; how one that is through has ended is told by the mark alone.
  const isOver = isHelper && mine.heat !== 'needs' && mine.heat !== 'working';
  // A helper works since it began, also while it asks its parent; while it works its line says without its pauses since when.
  const since = isHelper && isUnderWay(chat) && !asksPerson(chat) && chat.state !== 'working' ? (chat.helper?.beganAt ?? mine.since) : mine.since;
  const isAway = machine !== null && machine.state !== 'on';
  const saying = isAway ? { before: machine.seenAt === null ? t('list.machineAwayOpen', { machine: machine.name }) : t('list.machineAway', { machine: machine.name, time: clockOf(machine.seenAt, Date.now()) }) } : isHelper ? helperSaying(chat, asked?.ask) : sayingOf(chat, isOpen ? { ...mine, crew: undefined } : mine, asked?.ask, heldUntil);
  /** What somebody is asked, which the line cuts. */
  const question = saying && 'asks' in saying ? saying.words : undefined;
  // Under the heading of its project: rather the branch than nothing.
  const where = project ?? (saying || isHelper ? undefined : (chat.branch ?? undefined));
  const warm = useClock((now) => Math.round(warmthOf(chat, now) * 20) / 20);
  const isNew = !isOver && chat.unread && !isOn && (chat.state === 'resting' || chat.state === 'lost');
  const canAnswer = !asksParent(chat) && asked !== null && canAnswerHere(asked.ask);

  const putAway = () => (helpersAtWork(chat.id).length > 0 ? setPage('away') : archive(chat.id));
  const openMenu = (byHand: boolean) =>
    line.current?.querySelector('.chat-menu button')?.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: byHand ? 1 : 0 }));
  /** Opens it when the press has ended: a menu that is there before is closed by the end of the same press, in Safari. */
  const openAfter = () => {
    const ends = new AbortController();
    const over = (event: Event) => {
      ends.abort();
      setHeld(false);
      if (event.type === 'pointerup') setTimeout(() => openMenu(true));
    };
    press.current.isLong = true;
    setHeld(true);
    for (const name of ['pointerup', 'pointercancel']) window.addEventListener(name, over, { signal: ends.signal });
  };
  // A finger that rests on the line asks for its menu; Safari on a phone has no event for that.
  const began = (event: PointerEvent) => {
    const inLine = !(event.target as Element).closest('button, .over, dialog');
    press.current = { isDown: inLine, isLong: false, x: event.clientX, y: event.clientY, ...(inLine && event.pointerType === 'touch' && { timer: setTimeout(openAfter, 500) }) };
  };
  const over = () => {
    clearTimeout(press.current.timer);
    press.current.isDown = false;
  };
  // The line may go away under the finger.
  useEffect(() => () => clearTimeout(press.current.timer), []);

  const row = (
    <div
      ref={line} className="chat-line" style={{ '--warm': warm } as CSSProperties} data-heat={mine.heat} data-on={isOn || undefined} data-new={isNew || undefined} data-helper={isHelper || undefined} data-helper-end={isLastHelper || undefined} data-over={isOver || undefined} data-held={isHeld || undefined} data-marked={isMarked || undefined} data-bare={(where === undefined && !saying) || undefined}
      data-goals={mine.goals.asking > 0 || undefined} onPointerDown={began} onPointerMove={({ clientX, clientY }) => { if (Math.hypot(clientX - press.current.x, clientY - press.current.y) > trembles) clearTimeout(press.current.timer); }} onPointerUp={over} onPointerCancel={over}
      onContextMenu={(event) => {
        event.preventDefault();
        const { isDown, isLong, timer } = press.current;
        clearTimeout(timer);
        if (!isDown) openMenu(!isLong && event.button === 2);
        else if (!isLong) openAfter();
      }}
    >
      <a
        href={addressOf(placeOfChat(chat))} draggable={false} data-line="" aria-current={isOn ? 'page' : undefined}
        onClick={(event) => {
          if (press.current.isLong) return event.preventDefault();
          // Once some are marked a plain press marks too; without, it opens the chat as ever.
          if (!(event.metaKey || event.ctrlKey || event.shiftKey || isMarking())) return;
          event.preventDefault();
          const place = placeNow();
          mark(chat.id, event.shiftKey, 'chatId' in place ? place.chatId : null);
        }}
        // On a phone the question stands whole under the line.
        onFocus={({ currentTarget }) => { if (question && !isPhone && currentTarget.matches(':focus-visible')) showByKey(currentTarget.querySelector<HTMLElement>('.words')!, question); }}
        onBlur={hide}
        onKeyDown={(event) => {
          hide();
          if (event.nativeEvent.isComposing || chat.archivedAt !== null) return;
          const acts: Record<(typeof onLine)[keyof typeof onLine], () => void> = {
            'keys.does.rename': () => setPage('name'), 'keys.does.pin': () => void pin(chat.id, !chat.pinned), 'keys.does.archive': () => void putAway(),
          };
          const what = Object.values(onLine).find((one) => does(event, one));
          if (!what) return;
          event.preventDefault();
          acts[what]();
        }}
        onDoubleClick={(event) => { if (!event.metaKey && !event.ctrlKey && !event.shiftKey) setPage('name'); }}
      >
        {isMarked ? <CircleCheck className="marked" role="img" aria-label={t('marked.is')} /> : <Logo of={chat.adapter} />}
        {/* shortcut: a tip where the name is likely to be cut; a part that knows whether it is would be exact. */}
        <Tip text={!isHelper && chat.title.length > 26 ? chat.title : ''}><b><bdi>{chat.title}</bdi></b></Tip>
        <span className="under">
          {isHelper && <Mark state={markOf(chat)} label={stateOf(chat)} />}
          {where !== undefined && <span className="where"><bdi>{where}</bdi></span>}
          {machine && !isAway && project !== undefined && <span className="on-machine"><bdi>{t('list.onMachine', { machine: machine.name })}</bdi></span>}
          {saying && <Words saying={saying} className={canAnswer ? 'long' : undefined} tip={question} />}
          {canAnswer && <Words saying={askSaying(asked.ask, true)} className="short" />}
          {!saying && !isHelper && !isAway && chat.state === 'resting' && chat.archivedAt === null && <RowWork chat={chat} />}
          {isNew && <span className="unseen">{t('list.unseen')}</span>}
        </span>
        {chat.pinned && project === undefined && <Pin className="pinned small" role="img" aria-label={t('list.groups.pinned')} />}
        {/* Since when nobody reaches its machine is the one time that counts. */}
        {!isAway && chat.helper?.state !== 'waiting' && <When chat={chat} heat={mine.heat} since={since} />}
      </a>
      {isOpen !== undefined && mine.crew && (
        <Tip text={t('list.helpers', { count: mine.crew.count })}>
          <button className="crew-fold" type="button" aria-expanded={isOpen} aria-label={beside(t('list.helpers', { count: mine.crew.count }), chat.title)} data-rests={mine.crew.asking + mine.crew.working + mine.crew.waiting === 0 || undefined} onClick={() => onFold?.(isOpen)}><ChevronRight /></button>
        </Tip>
      )}
      <span className="over-of chat-menu"><Piece is="ChatMenuOf" button={<Button kind="bare" icon={MoreHorizontal} hint={t('list.menu.open', { title: chat.title })} />} chat={chat} page={page} onPage={setPage} /></span>
      {canAnswer && <AskHere key={asked.askId} chatId={chat.id} title={chat.title} asked={asked} isDue={isDue} />}
      {chat.archivedAt === null && !isHelper && <Cord chat={chat} isWorking={chat.state === 'working' || mine.heat === 'working' || mine.helpersWorking > 0} />}
    </div>
  );
  if (isHelper) return <HelperTip {...chat.options} title={chat.title} adapter={chat.adapter}>{row}</HelperTip>;
  if (!isPhone || chat.archivedAt !== null) return row;
  return (
    <Swipe
      acts={[
        { label: t(chat.pinned ? 'list.menu.unpin' : 'list.menu.pin'), icon: chat.pinned ? PinOff : Pin, does: () => pin(chat.id, !chat.pinned) },
        isAsleep(chat, Date.now()) ? { label: t('list.menu.wake'), icon: Sun, does: () => sleep(chat.id, null) } : { label: t('list.menu.sleep'), icon: Moon, does: () => setPage('sleep') },
        { label: t('list.menu.archive'), icon: Archive, does: putAway },
      ]}
    >{row}</Swipe>
  );
}

const same = (a: LineFacts | undefined, b: LineFacts | undefined) => a === b || JSON.stringify(a) === JSON.stringify(b);

/** A chat in the list. It draws itself again when its own chat has changed, or what is known of it, and for nothing else. */
export const ChatRow = memo(
  function ChatRow({ chatId, ...more }: ChatRowProps) {
    const chat = useChat(chatId);
    const machine = useMachineOf(chatId);
    return chat ? <Line chat={chat} machine={machine} {...more} /> : null;
  },
  (a, b) => a.chatId === b.chatId && a.project === b.project && a.isOn === b.isOn && a.isHelper === b.isHelper && a.isLastHelper === b.isLastHelper && a.isOpen === b.isOpen && a.isDue === b.isDue && a.heldUntil === b.heldUntil && same(a.facts, b.facts),
);
