import { does, useKey } from '../frame/keys.ts';
import { ArrowDown, FoldVertical } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type ReactNode } from 'react';
import type { Item } from '../../protocol/items.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { useInFocus } from '../frame/in-focus.ts';
import { useKept } from '../frame/kept.ts';
import { addressOf, go, usePlace } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import { ChatGoalsHere, useGoalsStandHere } from '../layouts/goal-place.tsx';
import { useWithMade } from './being-made.ts';
import { useLineTo } from '../live/machines.ts';
import type { ChatView } from '../live/store.ts';
import { wordsOf } from '../../protocol/reply.ts';
import { useChat, useChatRows, useIsBehind, useLists, useWaiting } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Mark } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { facts, t } from '../words/words.ts';
import { Aside } from './aside.tsx';
import { useAside } from './asides.ts';
import { useShowsThoughts } from './asked.ts';
import { Background } from './background.tsx';
import { boxHere } from './box-here.ts';
import { ChatPlaceContext, type ChatPlace, type Shown } from './chat-place.tsx';
import { Clock } from './clock.tsx';
import { useNotCutOff } from './cut-off.ts';
import { allWork, entryReader, guess, type Entry, type Opened } from './entries.ts';
import { FindBar } from './find-bar.tsx';
import { goingNow } from './going.ts';
import { filesNamed } from './links.ts';
import { markedWithFormulas } from './maths.ts';
import { Quote, quoteInto } from './quote.tsx';
import { Row } from './row.tsx';
import { MarkLine } from './turn-fold.tsx';
import { isNote, turnReader, wayTo, type Turn } from './turns.ts';
import { FoundHereContext, useFind, type Finding } from './use-find.ts';
import { useSeen } from './use-seen.ts';
import { useStay, type Kept } from './use-stay.ts';
import { sectionsOf, type Span } from './window.ts';
import { Viewer } from './viewer.tsx';
import { Head, OnItsWay, WentWith, type Asked } from './words.tsx';
import './transcript.css';
import '../layouts/transcript.css';

/** A chat being read: what was asked, what was done about it, and what came of it. `row`: the one that is wanted, where the address is that of another chat. */
export function Transcript(props: { chatId: string; row?: string | undefined }) {
  return <OfChat key={props.chatId} {...props} />;
}
function OfChat({ chatId, row }: { chatId: string; row?: string | undefined }) {
  return <Page chatId={chatId} name={chatId} chat={useChat(chatId)} row={row} view={useChatRows(chatId)} />;
}

type View = ChatView & { loadOlder(most?: number): void };
type About = Pick<ChatLine, 'adapter' | 'folder' | 'projectId'> & Partial<Pick<ChatLine, 'background' | 'doing' | 'unread' | 'state' | 'queue' | 'queueHeld' | 'isUp'>>;

/** The same for rows that are only read, and nothing is done with them. `name`: under which its folds and the place are kept. */
export const OnlyRead = (props: { name: string; chat: About; view: View; part?: PartOf }) => <Page key={props.name} chatId="" row={props.part?.row} {...props} />;
/** The rows are a part of this chat of ours. `row`: the one the address names; `opened`: what is open until somebody closes it. */
interface PartOf { chatId: string; row: string | undefined; opened: Opened }

/** A formula is copied as it was written: what the browser draws of it would be a heap of signs. */
function copyFormulas(event: ClipboardEvent<HTMLElement>): void {
  const marked = markedWithFormulas(document.getSelection());
  if (!marked) return;
  event.preventDefault();
  event.clipboardData.setData('text/plain', marked.text);
  event.clipboardData.setData('text/html', marked.html);
}

const none: Opened = {};
const atEnd: Kept = { follows: true, id: null, inRow: 0 };

/** `chatId` is empty where there is no chat of ours. */
function Page({ chatId, name, chat, part, row, view }: { chatId: string; name: string; chat: About | undefined; part?: PartOf; row: string | undefined; view: View }) {
  const { isLoaded, isComplete, older, loadOlder } = view;
  const atFirst = part?.opened ?? none;
  const [opened, setOpened] = useKept<Opened>(`opened:${name}`, atFirst);
  const ofChat = part?.chatId ?? chatId;
  const [left, leave] = useKept<Kept>(`read:${name}`, atEnd);

  const reads = useRef<Parameters<typeof useNotCutOff>[1]>(() => null);
  const { rows: told, isCutOff, isMissed } = useNotCutOff(view, (isNews) => reads.current(isNews));
  const rows = useWithMade(chatId, told);
  const showsThoughts = useShowsThoughts();
  const read = useMemo(() => turnReader(showsThoughts), [showsThoughts]);
  const flatten = useMemo(entryReader, []);
  const turns = useMemo(() => read(rows), [read, rows]);
  const entries = useMemo(() => flatten(turns, opened), [flatten, turns, opened]);
  const [, ask] = useAside(chatId);
  // Named after what it stands over: when older rows have come it is another one, and what is read keeps its place by its own row.
  const over = `older:${entries[0]?.id}`;
  const list = useMemo(() => [{ id: over, guess: 24 }, ...entries.map((entry) => ({ id: entry.id, guess: guess(entry) })), { id: 'last', guess: 24 }], [entries]);
  const { asked: askedNow, spans, laterOf } = useMemo(() => overview(entries), [entries]);
  // The same list as long as nothing else was asked, so that what grows below draws no head again.
  const asked = useSame(askedNow, (one, other) => one.id === other.id);

  const headOf = (index: number) => spans.find(({ start, end }) => start <= index && index < end)?.head ?? -1;
  const stay = useStay(list, left, headOf, { isMissed, isCutOff });
  const pinned = headOf(Math.max(1, stay.topRow));
  const { box, drawn, isAway, toEnd, stopSwing, hold, goTo, place } = stay;
  useEffect(() => () => leave(place()), []);
  const seqOf = (row: string | null) => entries.find(({ id }) => id === row)?.turn.items[0]?.firstSeq ?? 0;
  // From the start of its turn on: acts in a row are named by the first of them, and until that is there none has its name.
  reads.current = (isNews) => {
    const { follows, id } = place();
    return (follows && !isNews) || id === 'last' ? null : seqOf(id);
  };
  const [, tellReading] = useKept(`reading ${chatId}`, false);
  useEffect(() => tellReading(isAway), [isAway]);
  const { goals } = useLists();
  const isAsked = useGoalsStandHere() && left.follows && chatId !== '' && goals.some((goal) => goal.leadChatId === chatId && goal.state === 'needs-you');
  useFirstPlace({ isLoaded, isAsked, isUnread: chat?.unread === true && chat.state === 'resting' && left === atEnd, asked, goTo });

  const isBehind = useIsBehind(chatId);
  useSeen({ chatId, box, isUnread: isLoaded && chat?.unread === true && !isBehind && !isCutOff, isNearEnd: !isAway && drawn.to === list.length });

  // The top is near, or what is read is not there any more: what is older comes by itself.
  const isNearTop = isLoaded && drawn.from === 0;
  useEffect(() => {
    if ((isNearTop || isCutOff) && !isComplete && older === 'idle') loadOlder(isCutOff ? 200 : undefined);
  }, [isNearTop, isComplete, older, isCutOff, loadOlder]);

  const waiting = useWaiting(chatId);
  const newest = waiting.at(-1)?.action.message.id;
  useEffect(() => {
    if (newest) toEnd();
  }, [newest, toEnd]);

  // Before the core has said that it has it, only this page knows, and does not call it sent. Without a line it stands over the box (`OnTheirWay`), never in both places.
  const isAtRest = chat?.state !== 'working' && chat?.state !== 'asking';
  const isCut = useLineTo(ofChat).is !== 'on';
  // What could not come for want of a line comes with it, and nobody has to press for it.
  const wasCut = useRef(isCut);
  useEffect(() => {
    if (wasCut.current && !isCut && older === 'failed') loadOlder();
    wasCut.current = isCut;
  }, [isCut, older, loadOlder]);
  // Nor while what is new waits for it.
  useEffect(() => {
    if (!isCutOff || isCut || older !== 'failed') return;
    const timer = setTimeout(() => loadOlder(200), 3000);
    return () => clearTimeout(timer);
  }, [isCutOff, isCut, older, loadOlder]);
  const kept = goingNow(chat);
  const mine = isAtRest ? waiting.find(({ state, action }) => (state === 'accepted' || (state === 'on-its-way' && !isCut)) && !action.message.later) : undefined;
  const going = kept ?? mine?.action.message;
  // Nothing of its turn stands under the words yet: a short wait must not look like a chat that hangs.
  const newestEntry = entries.at(-1);
  const isSilent = chat?.state === 'working' && !chat.doing && !going && newestEntry?.turn.isLive === true && (newestEntry.kind === 'head' || newestEntry.kind === 'attached');

  const open = useCallback((id: string, holds: string, isOpen: boolean) => {
    hold(holds);
    setOpened({ ...latest.current, [id]: isOpen });
  }, [hold, setOpened]);
  const latest = useRef(opened);
  latest.current = opened;
  const find = useFind({ chatId, box, hasThoughts: showsThoughts, seqNow: () => seqOf(place().id), news: chat?.state });
  useJump({ chatId, row, turns, isLoaded, isComplete, older, loadOlder, goTo, find, opens: (ids) => setOpened({ ...latest.current, ...Object.fromEntries(ids.map((id) => [id, true])) }) });

  const step = (by: number) => {
    const { id } = place();
    const turnId = entries.find((entry) => entry.id === id)?.turn.id;
    const to = asked[asked.findIndex((one) => one.turnId === turnId) + by];
    if (to) goTo(to.id);
  };
  useStepKeys(step);
  useKey('A', () => (chatId ? ask({ about: '', question: '', chatId: null }) : false));
  // All of the work, or as each turn folds it by itself.
  useKey('V', () => setOpened(opened[allWork] ? atFirst : { [allWork]: true }));

  const [large, setLarge] = useState<{ pictures: Shown[]; at: number } | null>(null);
  const named = useNamed(rows);
  const agent = useNames()({ adapter: chat?.adapter ?? '', model: null });
  const [folder, projectId, adapter] = [chat?.folder, chat?.projectId ?? '', chat?.adapter ?? ''];
  const around = useMemo<ChatPlace>(() => ({
    chatId: ofChat, isPart: part !== undefined, projectId, folder, named, agent, adapter,
    fileAt: (path, line) => (ofChat ? addressOf({ view: 'files', chatId: ofChat, path: line ? `${path}:${line}` : path }) : undefined),
    changesAt: (path) => (ofChat ? addressOf({ view: 'changes', chatId: ofChat, path }) : undefined),
    openPicture: (pictures, at) => setLarge({ pictures, at }),
  }), [ofChat, part !== undefined, projectId, folder, named, agent, adapter]);

  const page = sectionsOf(drawn, spans);
  const drawRow = (index: number): ReactNode => {
    const entry = entries[index - 1]!;
    // Spacing goes by what comes before and after in the turn, not by what is in the page: a row whose height changes with the window is drawn without end.
    const near = (other: Entry | undefined) => (other?.turn.id === entry.turn.id ? kindOf(other) : undefined);
    return (
      <FoundHereContext key={entry.id} value={find?.row === entry.id}>
      <div data-row={entry.id} data-kind={kindOf(entry)} data-after={near(entries[index - 2])} data-before={near(entries[index])} data-depth={Math.min(entry.depth, 5) || undefined} data-in-run={inRun(entry) ? (inRun(entries[index]) ? '' : 'ends') : undefined} data-on-way={(entry.kind === 'row' && entry.isOnWay) || undefined} data-rail={railOf(entries[index - 2], entry, entries[index])}>
        {entry.kind === 'head' ? <Head item={entry.item} asked={asked} isComplete={isComplete} isPinned={index === pinned} later={laterOf.get(entry.turn.id) ?? 0} goTo={goTo} />
          : entry.kind === 'attached' ? <WentWith item={entry.item} asked={asked} isComplete={isComplete} later={laterOf.get(entry.turn.id) ?? 0} />
          : <Row entry={entry} opened={opened} onOpen={open} later={laterOf.get(entry.turn.id) ?? 0} />}
      </div>
      </FoundHereContext>
    );
  };

  return (
    <ChatPlaceContext value={around}>
      <div className="transcript">
        <div ref={box} className="page" role="region" aria-label={t('chat.talk')} tabIndex={0} aria-busy={!isLoaded} onCopy={copyFormulas}>
          {!isLoaded ? <Ghost chatId={ofChat} /> : (
            <>
              <Room height={page.top} />
              {drawn.from === 0 && <Older id={over} older={older} isComplete={isComplete} isCut={isCut} onAgain={loadOlder} />}
              {page.sections.map(({ span, hasFarHead, before, from, to, after }) => (
                <article key={span.id} aria-label={asked.find(({ turnId }) => turnId === span.id)?.text}>
                  {hasFarHead && drawRow(span.head)}
                  <Room height={before} />
                  {Array.from({ length: to - from }, (_, index) => drawRow(from + index))}
                  <Room height={after} />
                </article>
              ))}
              <Room height={page.bottom} />
              {drawn.to === list.length && (
                <div data-row="last" className="last">
                  {going && <OnItsWay key={going.id} message={going} starts={(kept !== null || mine?.state === 'accepted') && !chat?.isUp} />}
                  {entries.length === 0 && isComplete && !part && !going && !(isCut && waiting.length > 0) && <Blank agent={agent} projectId={projectId} />}
                  {chat?.doing?.kind === 'fold' && <MarkLine icon={FoldVertical} hint={chat.doing.since !== undefined && <Clock since={chat.doing.since} />}>{t('chat.folding')}</MarkLine>}
                  {isSilent && <div className="mark-line"><Mark state="working" /><p>{t('chat.thinking')}<span><Clock since={newestEntry!.turn.row?.at ?? newestEntry!.turn.items[0]!.at} /></span></p></div>}
                  {chatId && <Background chatId={chatId} rows={rows} />}
                  {chatId && <ChatGoalsHere chatId={chatId} />}
                </div>
              )}
            </>
          )}
        </div>
        {isAway && <div className="to-end" onTouchStart={(event) => stopSwing(event.target)}><Button icon={ArrowDown} label={t('chat.toEnd')} onPress={toEnd} /></div>}
        {chatId && <Aside chatId={chatId} agent={agent} />}
        {find && <FindBar find={find} />}
        {chatId && <Quote within={box} onQuote={(text, itemId) => { quoteInto(chatId, { text, chatId, itemId }); boxHere()?.focus(); }} onNew={(text, itemId) => { quoteInto(`new:${projectId}`, { text, chatId, itemId }); go({ view: 'new', projectId }); }} onAsk={(about) => ask({ about: about.slice(0, 8000), question: '', chatId: null })} />}
        {large && <Viewer pictures={large.pictures} first={large.at} onClose={() => setLarge(null)} />}
      </div>
    </ChatPlaceContext>
  );
}

const inRun = (entry: Entry | undefined) => entry?.inGroup || (entry?.kind === 'row' && entry.inRun);
/** A helper is a line of work as an act is, and many of them are as several acts in a row. */
const kindOf = (entry: Entry) => (entry.kind === 'row' ? entry.item.kind : entry.kind === 'helpers' ? 'run' : entry.kind === 'helper' || entry.kind === 'crew' ? 'act' : entry.kind);

/** What an agent does and says on the way to its answer hangs on one line, a stop for each. */
const isStep = (entry: Entry): boolean => entry.kind === 'run' || entry.kind === 'helper' || entry.kind === 'helpers' || entry.kind === 'crew' || (entry.kind === 'row' && (entry.item.kind === 'act' || entry.item.kind === 'ask' || entry.item.kind === 'thought' || entry.isOnWay));
/** Where on that line it stands: nowhere, or whether the line begins or ends with it. While a turn runs nobody knows which words are its answer: those between its steps, and those after them, stand on the line until it is over. */
function railOf(before: Entry | undefined, entry: Entry, after: Entry | undefined): string | undefined {
  const { turn } = entry;
  const isWords = (other: Entry) => other.kind === 'row' && other.item.kind === 'words' && other.item.body.who === 'agent';
  const steps = (other: Entry | undefined) => other !== undefined && other.turn.id === turn.id && isStep(other);
  const goesOn = (other: Entry | undefined) => steps(other) || (other !== undefined && turn.isLive && other.turn.id === turn.id && isWords(other));
  if (!isStep(entry) && !(turn.isLive && isWords(entry) && (steps(before) || steps(after)))) return undefined;
  return `${goesOn(before) ? '' : 'begins '}${goesOn(after) ? '' : 'ends'}`.trim();
}

/** Which rows belong to which turn,and all that was asked. Row 0 of the list is what stands over the first entry. */
function overview(entries: Entry[]) {
  const spans: Span[] = [];
  const asked: Asked[] = [];
  entries.forEach((entry, at) => {
    const index = at + 1;
    const turnId = entry.turn.id;
    let span = spans.at(-1);
    if (span?.id !== turnId) spans.push((span = { id: turnId, start: index, end: index, head: -1 }));
    span.end = index + 1;
    if (entry.kind !== 'head') return;
    span.head = index;
    const { text, files } = entry.item.body;
    asked.push({ id: entry.id, turnId, at: entry.item.at, text: wordsOf(text).trim().split('\n', 1)[0] || facts(...files.map(({ name }) => name)) });
  });
  const turns = [...new Set(entries.filter(({ turn }) => !isNote(turn)).map(({ turn }) => turn.id))];
  return { spans, asked, laterOf: new Map(turns.map((id, index) => [id, turns.length - 1 - index])) };
}

const Room = ({ height }: { height: number }) => height > 0 && <div aria-hidden style={{ height }} />;

/** Without a line the box says so already, and why older ones do not come is the same. */
function Older({ id, older, isComplete, isCut, onAgain }: { id: string; older: 'idle' | 'loading' | 'failed'; isComplete: boolean; isCut: boolean; onAgain(): void }) {
  return (
    <div data-row={id} className="older">
      {older === 'failed' && isCut ? null : older === 'failed' ? (
        <Notice level="trouble">{t('chat.olderFailed')} <Button kind="bare" label={t('state.tryAgain')} onPress={onAgain} /></Notice>
      ) : !isComplete && <p>{t('chat.loadingOlder')}</p>}
    </div>
  );
}

/** Lines where the words will stand. */
function Ghost({ chatId }: { chatId: string }) {
  const { is } = useLineTo(chatId);
  return (
    <div className="ghost">
      {is === 'away' ? <Notice level="trouble">{t('chat.loadFailed')}<br />{t('chat.loadsBack')}</Notice> : <span className="sr-only">{t('chat.loading')}</span>}
      <p aria-hidden>{Array.from({ length: 11 }, (_, index) => <i key={index} />)}</p>
    </div>
  );
}

function Blank({ agent, projectId }: { agent: string; projectId: string }) {
  const project = useLists().projects.find(({ id }) => id === projectId)?.name ?? '';
  return (
    <div className="blank">
      <h2>{t('chat.nothingYet')}</h2>
      <p>{t('chat.nothingYetHint', { agent, project })}</p>
    </div>
  );
}

/** What a goal asks comes first: it leads the goals, which are the last row. Else an answer that came while nobody looked is read from what was asked on. */
function useFirstPlace({ isLoaded, isAsked, isUnread, asked, goTo }: { isLoaded: boolean; isAsked: boolean; isUnread: boolean; asked: Asked[]; goTo(id: string, whole?: string): void }) {
  const [wasUnread] = useState(isUnread);
  const [wasAsked] = useState(isAsked);
  useLayoutEffect(() => {
    const last = asked.at(-1);
    if (isLoaded && wasAsked) goTo('last', '.goal-question');
    else if (isLoaded && wasUnread && last) goTo(last.id);
  }, [isLoaded]);
}

/** The address names a row, or the search has found one: whatever hides it is opened, and older rows are loaded until it is there. */
function useJump(parts: { chatId: string; row: string | undefined; turns: Turn[]; isLoaded: boolean; isComplete: boolean; older: string; loadOlder(most?: number): void; goTo(id: string): void; find: Finding | null; opens(ids: string[]): void }) {
  const { chatId, row, turns, isLoaded, isComplete, older, loadOlder, goTo, find, opens } = parts;
  const place = usePlace();
  const found = find?.row ?? undefined;
  const wanted = found ?? row ?? (place.view === 'chat' && place.chatId === chatId ? place.itemId : undefined);
  /** Where the page went last, for the address and for the search each: closing the one does not go back to the other. */
  const done = useRef<{ address?: string | undefined; search?: string | undefined }>({});
  const by = found ? 'search' : 'address';
  useEffect(() => {
    if (!found) done.current.search = undefined;
    // Without a row in the address the same one can be led to again.
    if (!wanted) done.current.address = undefined;
    if (!wanted || !isLoaded || done.current[by] === wanted) return;
    const way = wayTo(turns, wanted);
    // Acts in a row are named by the first of them: while rows of their turn are still to come, the name is not the last one.
    const isWhole = isComplete || older === 'failed' || !turns[0]?.items.some(({ itemId }) => itemId === wanted);
    if (way && isWhole) {
      done.current[by] = wanted;
      // What was found may stand in the row itself: in what a command printed.
      if (found || way.length > 0) opens(found ? [...way, wanted] : way);
      goTo(wanted);
    } else if (!way && found && turns.some(({ items }) => items.some(({ itemId }) => itemId === wanted))) {
      // It is here, but not drawn, such as an earlier state of a plan.
      find!.passOver();
    // The most the core gives at once: the place may lie thousands of rows back.
    } else if (!isComplete && older === 'idle') loadOlder(200);
  }, [wanted, turns, isLoaded, isComplete, older]);
}

/** The same list as before when all in it is. */
function useSame<T>(now: T[], isSame: (one: T, other: T) => boolean): T[] {
  const last = useRef(now);
  if (last.current.length !== now.length || !now.every((one, index) => isSame(one, last.current[index]!))) last.current = now;
  return last.current;
}

function useNamed(rows: Item[]): ReadonlyMap<string, string> {
  const files = useSame(useMemo(() => [...filesNamed(rows)], [rows]), (one, other) => one[0] === other[0] && one[1] === other[1]);
  return useMemo(() => new Map(files), [files]);
}


/** Option and an arrow go from what was asked to what was asked before or after. In a field they move the caret. */
function useStepKeys(step: (by: number) => void): void {
  const isMine = useInFocus();
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (!isMine()) return;
    const by = does(event, 'chat.askedBefore') ? -1 : does(event, 'chat.askedAfter') ? 1 : 0;
    if (by === 0) return;
    if ((event.target as Element).closest('input, textarea, [contenteditable]') || document.querySelector('dialog:modal')) return;
    event.preventDefault();
    step(by);
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => press(event);
    document.addEventListener('keydown', hear);
    return () => document.removeEventListener('keydown', hear);
  }, []);
}
