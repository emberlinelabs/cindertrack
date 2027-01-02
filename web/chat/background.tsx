import { ChevronDown, ChevronRight, Clock3, Terminal } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { BackgroundItem } from '../../protocol/events.ts';
import type { Item } from '../../protocol/items.ts';
import { visible } from '../../protocol/visible.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { HelperNow, HelperSince, runsOn, StopHelper } from '../crew/helper-chat.tsx';
import { helpersOf, stopHelpers, useHelper } from '../crew/helpers.ts';
import { asksPerson, atItSince, isUnderWay, markOf } from '../crew/state.ts';
import { treeOf } from '../crew/tree.ts';
import { ownBeside, placeOfChat } from '../crew/where.ts';
import { Drawn, mostDrawn, useDrawing, useSame } from '../drawn/drawn.tsx';
import { figureOf, type Figure } from '../drawn/figures.ts';
import { useKept } from '../frame/kept.ts';
import { Own } from '../frame/own.tsx';
import { addressOf, go } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import { stopInBackground } from '../list/own.ts';
import { nowAt } from '../list/saying.ts';
import { failed, tell } from '../list/way-back.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Logo } from '../parts/logo.tsx';
import { ShareBar } from '../parts/share-bar.tsx';
import { Tip } from '../parts/tip.tsx';
import { around, facts, share, t } from '../words/words.ts';
import { Clock } from './clock.tsx';
import { At, HelperLook, Quiet } from './helper-row.tsx';
import { effortWord } from './models.ts';
import { PrintedHere, usePrinted } from './printed-here.tsx';
import { mostBare, openAsks } from './turns.ts';
import './background.css';

/** A press sooner than this after the question came is the second half of a double press, and was not meant as its answer. */
const doublePress = 500;
/** Below this the rows go no further in: `background.css` knows no more. */
const deepest = 4;

/** One thing that goes on. */
interface Going {
  id: string;
  /** How many helpers it stands under; it ends with them. */
  depth: number;
  kind: BackgroundItem['kind'];
  /** The mark of the agent whose helper it is; null for what is none. */
  agent: string | null;
  /** Null: it waits for its turn. */
  since: number | null;
  waits: boolean;
  canStop: boolean;
  /** Of a helper: how it is drawn beside its line. */
  figure?: Figure;
  /** `isMany`: it has one line. */
  line(isMany: boolean): ReactNode;
}

/** What the talk tells of a helper of the agent's own, and its line does not. */
function toldOf(byParent: Map<string | null, Item[]>, item: Item | undefined) {
  const mine = (item && byParent.get(item.itemId)) ?? [];
  const act = item?.kind === 'act' && item.body.act.kind === 'helper' ? item.body.act : undefined;
  const isBusy = mine.some((row) => row.kind === 'act' && row.body.state === 'running');
  return { act, waits: openAsks(mine).length > 0, heardAt: isBusy ? undefined : (mine.at(-1) ?? item)?.at };
}

/** All that goes on for a chat beside its own turn: what its agent left running, and its helpers, whoever made them. Only here stands what they are at. A few as they are, more behind one line. `rows`: of its talk. */
export function Background({ chatId, rows }: { chatId: string; rows: Item[] }) {
  const chat = useChat(chatId);
  const nameOf = useNames();
  const everyone = helpersOf(useLists().chats, chatId);
  const helpers = everyone.filter(isUnderWay);
  const byParent = useMemo(() => Map.groupBy(rows, ({ parent }) => parent), [rows]);
  if (!chat || chat.background.length + helpers.length === 0) return null;
  // Those that began first stand first, and what one of them does moves none.
  helpers.sort((one, other) => (one.helper!.beganAt ?? Infinity) - (other.helper!.beganAt ?? Infinity) || (one.helper!.place ?? 0) - (other.helper!.place ?? 0));
  const stopAll = () => Promise.all([
    ...chat.background.filter(({ canStop }) => canStop).map(({ id }) => stopInBackground(chat.id, id)),
    ...(helpers.length > 0 ? [stopHelpers(chat.id).catch((error) => tell(() => failed(error)))] : []),
  ]);

  const ofItem = (item: BackgroundItem, depth: number): Going => {
    const { id, kind, since, canStop, itemId, doing, model, effort } = item;
    const base = { id, depth, kind, since, canStop };
    if (kind !== 'helper') return { ...base, agent: null, waits: false, line: (isMany) => (kind === 'command' ? <Command item={item} chatId={chat.id} isMany={isMany} /> : <Line item={item} chatId={chat.id} />) };
    const { act, waits, heardAt } = toldOf(byParent, itemId ? rows.find((row) => row.itemId === itemId) : undefined);
    return {
      ...base, agent: chat.adapter, waits,
      figure: { key: id, of: chat.background.find((one) => one.itemId !== undefined && one.itemId === item.within)?.id ?? null, agent: chat.adapter, is: waits ? 'waits' : 'working', doing: doing ?? null, writes: false, since },
      line: (isMany) => (
        <HelperGoing
          keptAs={`${chat.id} ${id}`} isMany={isMany} href={itemId && addressOf(ownBeside(chat.id, itemId))}
          mark={waits ? 'asks' : 'working'} logo={chat.adapter} title={visible(item.title)} gist={facts(model && nameOf({ adapter: chat.adapter, model }), effort && effortWord(effort)) || act?.model || act?.agent} wish={act?.wish}
          now={waits ? <span className="waits">{t('act.isWaiting')}</span> : <>{doing ? <At {...nowAt(doing)} /> : <span>{t('crew.works')}</span>}{heardAt !== undefined && <Quiet since={heardAt} />}</>}
          end={!waits && <Clock since={since} />}
          acts={canStop && <Button kind="bare" label={t('chat.stop')} hint={t('act.helperStops')} onPress={() => stopInBackground(chat.id, id)} />}
        />
      ),
    };
  };
  const ofHelper = (one: ChatLine): Going => ({
    id: one.id, depth: 0, kind: 'helper', agent: one.adapter, since: one.helper!.state === 'waiting' ? null : atItSince(one), waits: asksPerson(one), canStop: true, figure: figureOf(one),
    line: (isMany) => <ChatGoing chat={one} parentId={chat.id} isMany={isMany} gist={runsOn(one, nameOf)} />,
  });

  // Helpers first, each with all that stands under it.
  let isOfHelper = false;
  const [own, rest] = [[] as Going[], [] as Going[]];
  for (const { item, depth } of treeOf(chat.background)) {
    if (depth === 0) isOfHelper = item.kind === 'helper';
    (isOfHelper ? own : rest).push(ofItem(item, depth));
  }
  return <Tray chatId={chat.id} rows={rows} leader={{ agent: chat.adapter, name: chat.title }} all={[...own, ...helpers.map(ofHelper), ...rest]} ended={everyone.filter((one) => one.helper && !isUnderWay(one)).map((one) => figureOf(one))} stopAll={stopAll} />;
}

interface All { all: Going[]; stopAll(): Promise<unknown> }

/** `ended`: they have no line any more, but the drawing tells how they came home. */
function Tray({ chatId, rows, leader, all, ended, stopAll }: All & { rows: Item[]; ended: Figure[]; chatId: string; leader: { agent: string; name: string } }) {
  const [wantsOpen, setOpen] = useKept(`background ${chatId}`, false);
  const isMany = all.length > mostBare;
  const isOpen = wantsOpen || !isMany;
  // Scrolled back to, it stands there at once: only a press may move what is around it.
  const [cameOpen] = useState(isOpen);
  const box = useRef<HTMLElement>(null);
  const hasFocus = useRef(false);
  const list = useRef<HTMLUListElement>(null);
  const drawing = useDrawing();
  const lines = all.flatMap(({ figure }) => figure ?? []);
  const figures = useSame([...lines, ...ended]);
  const drawn = drawing !== 'none' && lines.length > 0 && lines.length <= mostDrawn ? drawing : null;
  // What had the focus may have ended meanwhile. The next key then goes on from here, not from the top of the page.
  useEffect(() => {
    if (hasFocus.current && document.activeElement === document.body) box.current?.focus({ preventScroll: true });
  });
  return (
    <section
      ref={box} className="background" tabIndex={-1} aria-label={t('chat.inBackground', { count: all.length })}
      onFocus={() => { hasFocus.current = true; }} onBlur={() => { hasFocus.current = false; }}
    >
      {isMany && <Head all={all} stopAll={stopAll} isOpen={isOpen} onOpen={setOpen} />}
      <Own is="TaskGrid" chatId={chatId} rows={rows} figures={figures} />
      {isOpen && (
        <div className="body" data-glides={!cameOpen || undefined}>
          <ul ref={list} data-drawn={drawn ?? undefined}>
            {all.map(({ id, depth, figure, line }) => <li key={id} data-depth={Math.min(depth, deepest) || undefined} data-figure={figure?.key}>{line(isMany)}</li>)}
            {drawn && (
              <li className="drawn-beside">
                <Drawn id={drawn} leader={leader} figures={figures} list={list} isTray />
                <button type="button" aria-label={t('drawn.open')} onClick={() => go({ view: 'flow', chatId })} />
              </li>
            )}
          </ul>
        </div>
      )}
    </section>
  );
}

function Head({ all, stopAll, isOpen, onOpen }: All & { isOpen: boolean; onOpen(open: boolean): void }) {
  const [askedAt, setAskedAt] = useState(0);
  // A helper of a helper goes with the one at the head of it.
  let goes = false;
  const count = all.filter((one) => {
    if (one.depth === 0) goes = one.canStop;
    return goes || one.canStop;
  }).length;
  const mayStop = isOpen && count > 1;
  const asks = askedAt > 0 && mayStop;
  // A question that lost its reason does not come back by itself.
  if (askedAt > 0 && !mayStop) setAskedAt(0);
  const answer = async () => {
    if (Date.now() - askedAt < doublePress) return;
    await stopAll();
    setAskedAt(0);
  };
  const signs = new Map(all.map((one) => [one.agent ?? one.kind, one]));
  const since = Math.min(...all.map((one) => one.since ?? Infinity));
  const waiting = all.filter(({ waits }) => waits).length;
  const [helpers, commands] = (['helper', 'command'] as const).map((kind) => all.filter((one) => one.kind === kind).length) as [number, number];
  return (
    <header>
      {/* It is always there, or a screen reader would not hear it change. */}
      <p role="status">{asks && t('chat.stopAllAsk', { count })}</p>
      {!asks && (
        <button type="button" className="unfold" aria-expanded={isOpen} onClick={() => onOpen(!isOpen)}>
          <span className="kinds" aria-hidden>{[...signs].map(([key, one]) => <Sign key={key} of={one} />)}</span>
          <b>{helpers + commands < all.length ? t('chat.inBackground', { count: all.length }) : facts(helpers > 0 && t('list.helpers', { count: helpers }), commands > 0 && t('chat.commands', { count: commands }))}</b>
          {waiting > 0 && <span className="waits">{t('list.goalsAsk', { count: waiting })}</span>}
          {since < Infinity && <Clock since={since} />}
          <ChevronDown className="small" />
        </button>
      )}
      {asks && <Button label={t('chat.stopAll')} onPress={answer} />}
      {/* One button for both, so that it keeps the focus. */}
      {mayStop && <Button kind="bare" label={asks ? t('panel.no') : `${t('chat.stopAll')}…`} onPress={() => setAskedAt(asks ? 0 : Date.now())} />}
    </header>
  );
}

function Sign({ of: { agent, kind } }: { of: Pick<Going, 'agent' | 'kind'> }) {
  return <span className="sign">{agent !== null ? <Logo of={agent} /> : kind === 'command' ? <Terminal aria-hidden /> : <Clock3 aria-hidden />}</span>;
}

/** A command: what it is for and its line, or the line alone, and how much of its tests is over where its log tells that. It opens to what it prints. */
function Command({ item, chatId, isMany }: { item: BackgroundItem; chatId: string; isMany: boolean }) {
  const [isOpen, setOpen] = useKept(`background ${chatId} ${item.id}`, false);
  const turn = () => setOpen(!isOpen);
  const title = visible(item.title);
  const over = usePrinted(chatId, item.runsTests ? item.id : null, true).value?.testsOver;
  return (
    // Its line alone needs no second one, and gets none when the number comes; a phone, where that one is needed, has it from the beginning.
    <div className="helper-row" data-look={isMany || !item.command ? 'many' : undefined}>
      <div className="line">
        <button type="button" className="who" aria-expanded={isOpen} onClick={turn}>
          <span className="name">{item.command ? <bdi>{title}</bdi> : <code dir="ltr">{title}</code>}</span>
          <Sign of={{ agent: null, kind: 'command' }} />
          {(item.command || item.runsTests) && (
            <span className="now">
              {item.command && <At before="" code={visible(item.command)} />}
              {over !== undefined && <TestsOver share={over} />}
            </span>
          )}
          <span className="end"><Clock since={item.since} /></span>
        </button>
        {item.canStop && <Button kind="bare" label={t('chat.stop')} onPress={() => stopInBackground(chatId, item.id)} />}
        {/* For the hand, in the column of the others. The line itself is the button for all else. */}
        <button type="button" className="unfold" tabIndex={-1} aria-hidden aria-expanded={isOpen} onClick={turn}><ChevronRight /></button>
      </div>
      {isOpen && <PrintedHere chatId={chatId} id={item.id} />}
    </div>
  );
}

/** The words are apart from the number: where it is tight they go, and only for the eye. */
function TestsOver({ share: over }: { share: number }) {
  const [before, after] = around('chat.testsOver', 'share');
  return <span className="tests-over"><span><span>{before}</span>{share(over)}<span>{after}</span></span><ShareBar value={over} aria-hidden /></span>;
}

/** What comes back by itself. */
function Line({ item, chatId }: { item: BackgroundItem; chatId: string }) {
  const title = visible(item.title);
  return (
    <div className="going">
      <Sign of={{ agent: null, kind: item.kind }} />
      <Tip text={title.length > 26 ? title : ''}><span className="name"><bdi>{title}</bdi></span></Tip>
      <Clock since={item.since} />
      {item.canStop && <Button kind="bare" label={t('chat.stop')} onPress={() => stopInBackground(chatId, item.id)} />}
    </div>
  );
}

type Look = Parameters<typeof HelperLook>[0];
/** `keptAs`: whether it is open outlives that one reads further up. */
function HelperGoing({ keptAs, isMany, ...its }: Omit<Look, 'look' | 'isOpen' | 'onOpen'> & { keptAs: string; isMany: boolean }) {
  const [isOpen, setOpen] = useKept(`background ${keptAs}`, false);
  return <HelperLook {...its} look={isMany ? 'many' : undefined} isOpen={isOpen} onOpen={its.wish || its.gist ? () => setOpen(!isOpen) : undefined} />;
}

function ChatGoing({ chat, parentId, isMany, gist }: { chat: ChatLine; parentId: string; isMany: boolean; gist: string }) {
  return (
    <HelperGoing
      keptAs={chat.id} isMany={isMany} href={addressOf(placeOfChat(chat))} mark={markOf(chat)} logo={chat.adapter} title={visible(chat.title)} gist={gist}
      now={<HelperNow chat={chat} />} end={<HelperSince chat={chat} />} acts={<StopHelper id={chat.id} />} wish={useHelper(parentId, chat.id)?.task}
    />
  );
}
