import { defaultRangeExtractor, measureElement, useVirtualizer } from '@tanstack/react-virtual';
import { ArrowLeft, Check, ChevronRight, Columns3, Plus, Star } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Piece } from '../frame/pieces.tsx';
import { addressOf, go, usePlace } from '../frame/place.ts';
import { PlanSchema } from '../../protocol/services.ts';
import { machineOf } from '../../protocol/machines.ts';
import { useAnswer } from '../live/answers.ts';
import { here } from '../live/here.ts';
import type { ProjectLine } from '../../protocol/wire.ts';
import { isLoose, projectName } from '../live/loose.ts';
import { useMachineOf, useMachines } from '../live/machines.ts';
import { useChat, useGoal, useLineState, useLists, useOlder } from '../live/use-store.ts';
import { asksPerson } from '../crew/state.ts';
import { actIn, ownBeside } from '../crew/where.ts';
import { elsewhereOf, OutsideRow, useOutside } from '../outside/in-list.tsx';
import { Button } from '../parts/button.tsx';
import { useInText } from '../parts/in-text.ts';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { Tip } from '../parts/tip.tsx';
import { facts, t } from '../words/words.ts';
import { plansIn } from './plans.ts';
import { ChatRow, HelperTip, Words, type LineFacts } from './chat-line.tsx';
import { useClock } from './clock.ts';
import { useGlide } from './glide.ts';
import { useHold } from './hold.ts';
import { showsChats } from './marked.ts';
import { archivedOf, calm, crewOf, familiesOf, isAsleep, isWarm, layOut, type Entry, type Family, type View } from './order.ts';
import { own } from './own.ts';
import { moveProject } from './project-acts.ts';
import { useRemembered } from './remembered.ts';
import { nowAt } from './saying.ts';
import { goneFor } from './times.ts';
import './list.css';

export const useOrder = () => useRemembered<View['by']>('list.by', 'heat');

/** The chat that is open, also while one looks at its goals, its files or one goal of it. */
function useOnScreen(): string | null {
  const place = usePlace();
  const goal = useGoal(place.view === 'goal' ? place.goalId : '');
  return 'chatId' in place ? place.chatId : (goal?.leadChatId ?? null);
}

const headWords = (entry: Extract<Entry, { kind: 'head' }>): string =>
  entry.name === 'needs' ? t('goal.groups.needsYou') : entry.name === 'outside' ? t('outside.name') : entry.name === 'project' ? '' : t(`list.groups.${entry.name}`);

function Head({ entry, project, apart, onFold }: { entry: Extract<Entry, { kind: 'head' }>; project?: ProjectLine; apart?: boolean; onFold: () => void }) {
  const { name, count, isOpen, isPartial } = entry;
  const machine = useMachineOf(project?.id ?? '');
  const isPinned = project !== undefined && !project.missing && project.place !== undefined;
  const loose = project !== undefined && isLoose(project.id);
  const isEmpty = name === 'project' && count === 0 && !isOpen && !isPinned;
  const words = (
    <>
      <ProjectMark of={project} />
      <bdi>{project ? project.name : headWords(entry)}</bdi>
      {machine && <span className="on-machine"><bdi>{t('list.onMachine', { machine: machine.name })}</bdi></span>}
      {(name !== 'project' || count > 0) && <span className="count">{count}{isPartial && '+'}</span>}
    </>
  );
  return (
    <h2 className="list-head" data-name={name} data-pinned={isPinned || undefined} data-empty={isEmpty || undefined} data-apart={apart || undefined} data-loose={loose || undefined}>
      {isOpen === undefined ? (
        name === 'warm' ? <Tip text={t('list.warmMeans')}><span tabIndex={0} aria-description={t('list.warmMeans')}>{words}</span></Tip> : <span>{words}</span>
      ) : (
        <button type="button" aria-expanded={isOpen} onClick={onFold}><ChevronRight />{words}</button>
      )}
      {project && (project.missing ? <span className="gone">{t('list.groups.gone')}</span> : (
        <span className="project-acts">
          {!loose && <Piece is="ProjectMenu" project={project} />}
          <span className="project-new"><Button kind="bare" icon={Plus} hint={t('list.newIn', { project: project.name })} onPress={() => go({ view: 'new', projectId: project.id })} /></span>
          {!loose && (
            <span className="project-pin" data-pinned={isPinned || undefined}>
              <Button kind="bare" icon={<Star className="pin-star" data-pinned={isPinned || undefined} />} hint={facts(t(isPinned ? 'list.menu.unpin' : 'row.toTop'), project.name)} onPress={() => moveProject(project, isPinned ? 'free' : 'top')} />
            </span>
          )}
        </span>
      ))}
    </h2>
  );
}

/** Those of a chat's helpers that are through, behind the ones that are not. */
function OverLine({ entry: { count, wrong, unseen, isOpen }, onFold }: { entry: Extract<Entry, { kind: 'over' }>; onFold: () => void }) {
  const news = facts(wrong > 0 && t('crew.wrong', { count: wrong }), unseen > 0 && t('list.newInHelpers', { count: unseen }));
  return (
    <button className="list-helpers" type="button" aria-expanded={isOpen} onClick={onFold}>
      <ChevronRight /><span>{t('list.over', { count })}</span>{news && <em>{news}</em>}
    </button>
  );
}

/** Between the first of several models with the same words and the others: leads to where they stand side by side. */
function ComparedLine({ id, count, isOpen, onFold }: { id: string; count: number; isOpen: boolean; onFold: () => void }) {
  const place = usePlace();
  return (
    <div className="list-compared">
      <button className="list-helpers" type="button" aria-expanded={isOpen} aria-label={t('compare.models', { count })} onClick={onFold}><ChevronRight /></button>
      <a href={addressOf({ view: 'compare', id })} aria-current={(place.view === 'compare' && place.id === id) || undefined}><Columns3 /><span>{t('compare.name')}</span></a>
    </div>
  );
}

/** One of the agent's own helpers: it has no chat, and leads to its page. */
function OwnHelper({ entry: { chatId, background, depth }, isOn, isLastHelper }: { entry: Extract<Entry, { kind: 'own-helper' }>; isOn: boolean; isLastHelper: boolean }) {
  // The list may hold still while it goes on.
  const chat = useChat(chatId);
  const its = chat?.background.find(({ id }) => id === background.id) ?? background;
  const { title, since, doing, itemId } = its;
  const text = useClock((now) => goneFor(now - since));
  const line = (
    <div className="chat-line" data-helper="" data-helper-end={isLastHelper || undefined} data-depth={Math.min(depth, 4) || undefined} data-heat="working">
      <a href={addressOf(itemId === undefined ? { view: 'chat', chatId } : ownBeside(chatId, itemId))} data-line="" aria-current={isOn ? 'page' : undefined}>
        {chat && <Logo of={chat.adapter} />}
        <b><bdi>{title}</bdi></b>
        <span className="under"><Mark state="working" label={t('crew.works')} />{doing && <Words saying={nowAt(doing)} />}</span>
        <time>{text}</time>
      </a>
    </div>
  );
  return chat ? <HelperTip {...its} adapter={chat.adapter}>{line}</HelperTip> : line;
}

/** Older ones than were told. Drawn is looked at: the list draws only what is in view. */
function Older({ of, projectId, isLookedAt }: Parameters<typeof useOlder>[0] & { isLookedAt: boolean }) {
  const { state, ask } = useOlder({ of, projectId }, isLookedAt);
  if (state === 'all') return null;
  return <button className="list-more" type="button" disabled={state === 'loading'} onClick={ask}>{t(state === 'loading' || isLookedAt ? 'list.loading' : 'list.showOlder')}</button>;
}

/** Up and down go from line to line; the browser's Tab goes through all there is on them. */
function step(event: KeyboardEvent<HTMLElement>): void {
  if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
  const lines = [...event.currentTarget.querySelectorAll<HTMLElement>('[data-line], .crew-fold, .list-helpers, .list-head > button')];
  const at = lines.findIndex((line) => line === document.activeElement);
  const next = lines[at + (event.key === 'ArrowDown' ? 1 : -1)];
  if (at < 0 || !next) return;
  event.preventDefault();
  next.focus();
}

/** Where each list was left: on a phone it goes away while one reads a chat. */
const scrolledTo = new Map<string, number>();

/** Only what is in view is drawn. `children` draws one entry; it is called again for each when the list itself changes. */
function Lines({ entries, name, children }: { entries: Entry[]; name: string; children: (entry: Entry) => ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(-1);
  const inText = useInText();
  const virtual = useVirtualizer({
    count: entries.length,
    getScrollElement: () => box.current,
    getItemKey: (index) => entries[index]!.key,
    estimateSize: (index) => inText('projectId' in entries[index]! && entries[index].kind === 'outside' ? 46 : { head: 34, chat: 46, over: 28, compared: 28, 'own-helper': 28, more: 30, older: 30, 'outside-in': 26, outside: 32, says: 24, landed: 36 }[entries[index]!.kind]),
    // On a phone the list has no height while a chat stands before it. A line that forgot its own would lead back to another place.
    measureElement: (line, entry, its) => measureElement(line, entry, its) || (its.itemSizeCache.get(its.options.getItemKey(its.indexFromElement(line))) ?? 0),
    overscan: 6,
    initialOffset: scrolledTo.get(name) ?? 0,
    // The line that has the focus stays, or the next key would go nowhere.
    rangeExtractor: (range) => {
      const seen = defaultRangeExtractor(range);
      return focused < 0 || focused >= entries.length || seen.includes(focused) ? seen : [...seen, focused].sort((a, b) => a - b);
    },
  });
  const drawn = virtual.getVirtualItems();
  const glide = useGlide(box, useMemo(() => entries.map(({ key }) => key), [entries]), drawn);
  return (
    <div
      {...glide} className="list-lines" ref={box} onScroll={(event) => scrolledTo.set(name, event.currentTarget.scrollTop)} onKeyDown={step}
      onFocus={(event) => setFocused(Number(event.target.closest<HTMLElement>('[data-index]')?.dataset.index ?? -1))} onBlur={() => setFocused(-1)}
    >
      <div role="list" aria-label={name} style={{ height: virtual.getTotalSize() }}>
        {drawn.map(({ index, key, start }) => (
          <div key={key} ref={virtual.measureElement} data-index={index} role="listitem" aria-setsize={entries.length} aria-posinset={index + 1} style={{ transform: `translateY(${start}px)` }}>
            {children(entries[index]!)}
          </div>
        ))}
      </div>
    </div>
  );
}

const factsOf = ({ heat, since, goals, helpersAsking, helpersWorking }: Family): LineFacts => ({ heat, since, goals, helpersAsking, helpersWorking });

/** The chats, by heat or by project. It says so itself when there are none, or none yet. */
export function Chats() {
  const all = useLists();
  const away = useMachines().filter(({ state }) => state !== 'on').map(({ id }) => id).join();
  // A goal on a machine nobody reaches cannot be answered, so it does not lead the list; its chats say themselves since when (the core keeps them quiet).
  const lists = useMemo(() => (away ? { ...all, goals: all.goals.filter(({ id }) => !away.split(',').includes(machineOf(id) ?? '')) } : all), [all, away]);
  const line = useLineState();
  const place = usePlace();
  const onScreen = useOnScreen();
  const [by] = useOrder();
  const [opened, setOpened] = useRemembered<Record<string, boolean>>('list.opened', {});
  const { isHeld, hands } = useHold();
  // A chat cools or wakes without anybody telling: their number changes then, and only then this is laid out anew.
  const turns = useClock((now) => `${lists.chats.filter((chat) => isWarm(chat, now)).length} ${lists.chats.filter((chat) => isAsleep(chat, now)).length}`);

  const outside = useOutside(lists.projects);
  const fresh = useMemo(() => ({ now: Date.now(), families: familiesOf(lists, Date.now(), onScreen), outside }), [lists, onScreen, turns, outside.inProjects, outside.troubles]);
  const held = useRef(fresh);
  if (!isHeld || held.current.families.length === 0) {
    held.current = fresh;
    own.clear();
  }
  const families = calm(held.current.families, fresh.families, own);
  const { store } = here();
  const hasOlder = (projectId: string | null) => store.partOf({ of: 'chats', projectId }) !== 'all';
  const { inProjects, elsewhere, troubles } = held.current.outside;
  const view = { by, opened, onScreen, now: held.current.now, hasOlder, outside: inProjects, troubles };
  // Without chats it needs no head: nobody would look for it there.
  const loose = (lists.loose ?? []).filter(({ id }) => lists.chats.some((chat) => chat.projectId === id && chat.archivedAt === null)).map((one) => ({ ...one, name: projectName(one.id, []) }));
  const placed = [...lists.projects, ...loose];
  const landed = lists.goals.filter(({ landedAlone }) => landedAlone).length;
  const entries: Entry[] = [...(landed > 0 ? [{ kind: 'landed', key: 'landed', count: landed } as const] : []), ...layOut(families, placed, view), ...elsewhereOf(elsewhere, opened)];
  // Also while the lines stand still: who asks now is told at once.
  const facts = useMemo(() => new Map(fresh.families.map((family) => [family.chat.id, { ...factsOf(family), crew: crewOf(family, onScreen) }])), [fresh]);
  const projects = new Map(placed.map((project) => [project.id, project]));
  const projectOf = new Map(lists.chats.map((chat) => [chat.id, chat.projectId]));
  const asking = new Set(lists.chats.filter(asksPerson).map(({ id }) => id));
  useEffect(() => showsChats(entries.flatMap((entry) => (entry.kind === 'chat' ? [entry.chatId] : []))));
  const due = entries.find((entry) => entry.kind === 'chat' && asking.has(entry.chatId));
  const { value: plan } = useAnswer(PlanSchema, '/api/plan');
  const heldUntil = new Map(plansIn(plan).flatMap(({ held: waiting }) => waiting.map(({ chatId, until }) => [chatId, until] as const)));
  const toggle = (key: string, isOpen: boolean) => setOpened((old) => ({ ...old, [key]: !isOpen }));

  if (inProjects.size + elsewhere.length === 0 && lists.chats.every((chat) => chat.archivedAt !== null) && (by === 'heat' || lists.projects.length === 0)) {
    if (line.is === 'new') return <div className="list-lines list-waits" role="status" aria-label={t('list.loading')}>{[...'123456'].map((n) => <i key={n} aria-hidden="true" />)}</div>;
    return (
      <div className="list-lines list-empty">
        <p>{t('list.empty')}</p>
        <p>{t('list.emptyHint')}</p>
        <Button icon={Plus} label={t('chat.new')} onPress={() => go({ view: 'new' })} />
      </div>
    );
  }

  /** The subagent that is read, as long as it has a line here: then that is the one that is open, and not that of the chat it works for. */
  const act = place.view === 'helper' ? place.helperId : place.view === 'agent' ? actIn(place.path) : null;
  const read = act !== null && 'chatId' in place ? entries.find((entry) => entry.kind === 'own-helper' && entry.chatId === place.chatId && entry.background.itemId === act)
    : place.view === 'agent' ? entries.find((entry) => entry.kind === 'chat' && entry.chatId === place.path) : undefined;
  // Under the heading of its project a line does not name it again.
  let section = '';
  const underProject = new Set<string>();
  for (const entry of entries) {
    if (entry.kind === 'head') section = entry.name;
    else if (entry.kind === 'chat' && section === 'project') underProject.add(entry.chatId);
  }
  const isHelperEntry = (entry: Entry | undefined) => entry !== undefined && ((entry.kind === 'chat' && entry.isHelper) || entry.kind === 'own-helper');
  const lastHelpers = new Set(entries.filter((entry, index) => isHelperEntry(entry) && !isHelperEntry(entries[index + 1])).map(({ key }) => key));
  const apartHeads = new Set(entries.filter((entry, index) => entry.kind === 'head' && entry.name === 'project' && index > 0 && entries[index - 1]?.kind !== 'head').map(({ key }) => key));
  return (
    <div className="list-hold" data-by={by} {...hands}>
      <Lines entries={entries} name={t('list.name')}>
        {(entry) => {
          if (entry.kind === 'head') return <Head entry={entry} project={entry.projectId === undefined ? undefined : projects.get(entry.projectId)} apart={apartHeads.has(entry.key)} onFold={() => toggle(entry.key, entry.isOpen!)} />;
          if (entry.kind === 'compared') return <ComparedLine id={entry.id} count={entry.count} isOpen={entry.isOpen} onFold={() => toggle(entry.key, entry.isOpen)} />;
          if (entry.kind === 'over') return <OverLine entry={entry} onFold={() => toggle(entry.key, entry.isOpen)} />;
          if (entry.kind === 'own-helper') return <OwnHelper entry={entry} isOn={entry === read} isLastHelper={lastHelpers.has(entry.key)} />;
          if (entry.kind === 'older') return <Older of="chats" projectId={entry.projectId} isLookedAt={entry.isLookedAt} />;
          if (entry.kind === 'more') return <button className="list-more" type="button" onClick={() => toggle(entry.key, false)}>{t('list.more', { count: entry.count })}</button>;
          if (entry.kind === 'outside-in') return <h3 className="outside-in"><bdi>{entry.name}</bdi><span>{entry.count}</span></h3>;
          if (entry.kind === 'outside') return <OutsideRow line={entry.line} project={entry.projectId === undefined ? undefined : projects.get(entry.projectId)?.name} isOn={place.view === 'outside' && place.adapter === entry.line.adapter && place.id === entry.line.id} />;
          if (entry.kind === 'landed') return <a className="list-landed" href={addressOf({ view: 'all' })} data-line=""><Check /><span>{t('goal.landedCount', { count: entry.count })}</span></a>;
          if (entry.kind === 'says') return <p className="list-says" role="status">{entry.text}</p>;
          const { chatId, isHelper, fold } = entry;
          const saysProject = !isHelper && !underProject.has(chatId);
          return (
            <ChatRow
              chatId={chatId} isHelper={isHelper} isLastHelper={lastHelpers.has(entry.key)} isOn={read ? entry === read : chatId === onScreen} isDue={entry === due} heldUntil={heldUntil.get(chatId)}
              facts={facts.get(chatId)} isOpen={fold?.isOpen} onFold={(isOpen) => toggle(fold!.key, isOpen)} project={saysProject ? (projects.get(projectOf.get(chatId) ?? '')?.name ?? '') : undefined}
            />
          );
        }}
      </Lines>
    </div>
  );
}

/** What was put away, the last one first. */
export function Archived({ onBack }: { onBack: () => void }) {
  const { chats, projects } = useLists();
  const onScreen = useOnScreen();
  const away = useMemo(() => archivedOf(chats), [chats]);
  const projectOf = new Map(away.map((chat) => [chat.id, chat.projectId]));
  // Looked at from the first moment, when there is nothing of them yet.
  const { state } = useOlder({ of: 'away', projectId: null }, away.length === 0);
  const entries: Entry[] = away.map((chat) => ({ kind: 'chat', key: `chat:${chat.id}`, chatId: chat.id, isHelper: false }));
  if (state !== 'all') entries.push({ kind: 'older', key: 'older', projectId: null, isLookedAt: true });
  useEffect(() => showsChats(away.map(({ id }) => id)), [away]);
  return (
    <>
      <div className="list-away">
        <Button kind="bare" icon={ArrowLeft} hint={t('list.back')} onPress={onBack} />
        <h2>{t('list.archive')} <span className="count">{away.length}{state !== 'all' && '+'}</span></h2>
      </div>
      {entries.length === 0 ? <div className="list-lines list-empty"><p>{t('list.nothingAway')}</p></div> : (
        <Lines entries={entries} name={t('list.archive')}>
          {(entry) => entry.kind === 'older' ? <Older of="away" projectId={null} isLookedAt /> : entry.kind === 'chat' && <ChatRow chatId={entry.chatId} isOn={onScreen === entry.chatId} project={projectName(projectOf.get(entry.chatId)!, projects)} />}
        </Lines>
      )}
    </>
  );
}
