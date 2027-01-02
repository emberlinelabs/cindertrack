import { ArrowRight, ChevronDown, CornerDownRight, File, Folder, GitBranch, GitCommitHorizontal, type LucideIcon } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { z } from 'zod';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { OutsideSchema } from '../../protocol/outside.ts';
import { isEnoughToFind } from '../../protocol/plain.ts';
import { AgentsSchema, FoundSchema, type FoundWords } from '../../protocol/services.ts';
import { visible } from '../../protocol/visible.ts';
import { useFeature } from '../frame/features.ts';
import { useFindsSecond } from '../frame/finding.ts';
import { everywhere, keyFact, keyOf } from '../frame/keys.ts';
import { addressOf, go, openBeside, usePlace } from '../frame/place.ts';
import { isUnderThumb, useRoomForTwo, useWidth } from '../frame/width.ts';
import { late } from '../frame/late.ts';
import { act } from '../live/act.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useGuest } from '../live/guest.ts';
import { useChat, useLists, useOlder } from '../live/use-store.ts';
import { outsideWay } from '../outside/in-list.tsx';
import { ReadSoFar } from '../outside/read-so-far.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { Kbd } from '../parts/kbd.tsx';
import { ProjectMark } from '../parts/project-mark.tsx';
import { useSettings } from '../settings/ask.ts';
import { runQuick, sayQuick, useQuickCommands } from '../shells/quick.ts';
import { facts, t, type WordKey } from '../words/words.ts';
import { useItemsOf } from './chat-menu.tsx';
import { find, type Doing, type GroupName, type Hit, type Saved } from './finding.ts';
import { useInProject } from './in-project.ts';
import { ledTo, wordsOf } from './match.ts';
import type { toFind } from './to-find.ts';
import { useRemembered } from './remembered.ts';
import { ago } from './times.ts';
import { tellFailed } from './way-back.ts';

const groupNames: Record<GroupName, WordKey> = { chats: 'list.finder.chats', goals: 'list.finder.goals', surfaces: 'surface.ones', projects: 'list.finder.projects', doings: 'list.finder.doings', outside: 'outside.name', files: 'frame.files', commits: 'change.commits', branches: 'change.branches' };
const signs: Partial<Record<GroupName, LucideIcon>> = { files: File, commits: GitCommitHorizontal, branches: GitBranch };

type Said = { query: string; found: FoundWords; state: 'looking' | 'there' | 'failed'; pages: number };
const nothingFound: FoundWords = { chats: [], goals: [], words: [], more: false, outside: [], moreOutside: false };
const nothing: Said = { query: '', found: nothingFound, state: 'there', pages: 1 };
/** So many chats the core tells at a time (`core/find.ts`). */
const perPage = 30;
/** Long enough that a fast hand asks once a word, not once a letter. */
const pause = 120;

/** What was said in the chats. The last answer stands until the next one is there. `goOn` asks for more of it. */
function useSaid(query: string): Said & { goOn(): void } {
  const [said, setSaid] = useState(nothing);
  const isAsked = isEnoughToFind(wordsOf(query).join(''));
  useEffect(() => {
    if (!isAsked) return setSaid(nothing);
    let isMeant = true;
    setSaid((before) => ({ ...before, state: 'looking' }));
    const look = () =>
      ask(FoundSchema, `/api/find?${new URLSearchParams({ words: query })}`).then(
        (found) => isMeant && setSaid({ query, found, state: 'there', pages: 1 }),
        () => isMeant && setSaid({ query, found: nothingFound, state: 'failed', pages: 1 }),
      );
    const timer = setTimeout(look, pause);
    return () => {
      isMeant = false;
      clearTimeout(timer);
    };
  }, [query, isAsked]);
  function goOn(): void {
    const { query: its, found, pages } = said;
    if (!found.more && !found.moreOutside) return setSaid({ ...said, pages: pages + 1 });
    const isSame = (now: Said) => now.query === its && now.pages === pages;
    setSaid({ ...said, state: 'looking' });
    ask(FoundSchema, `/api/find?${new URLSearchParams({ words: its, skip: String(pages * perPage) })}`).then(
      ({ words, more, outside, moreOutside }) => setSaid((now) => (isSame(now) ? {
        ...now, state: 'there', pages: pages + 1,
        found: {
          ...found, more, moreOutside,
          words: [...found.words, ...words.filter(({ chatId }) => found.words.every((one) => one.chatId !== chatId))],
          outside: [...found.outside, ...outside.filter(({ adapter, id }) => found.outside.every((one) => one.id !== id || one.adapter !== adapter))],
        },
      } : now)),
      () => setSaid((now) => (isSame(now) ? { ...now, state: 'failed' } : now)),
    );
  }
  return { ...said, goOn };
}

/** Commands of the project whose chat is open; of many only the first before something is looked for. */
function useCommands(isLooking: boolean): Doing[] {
  const place = usePlace();
  const chat = useChat('chatId' in place ? place.chatId : '');
  const [projectId, chatId] = [chat?.projectId ?? '', chat?.id ?? ''];
  const found = useQuickCommands(chat ? { projectId, chatId } : null);
  const all: Doing[] = [
    ...(found?.prompts ?? []).map((prompt) => ({ name: t(prompt.send ? 'desk.prompts.doSend' : 'desk.prompts.doPut', { name: prompt.name }), under: visible(prompt.text), to: () => void sayQuick(chatId, prompt).catch(tellFailed) })),
    ...(found?.commands ?? []).map((command) => ({ name: t('list.finder.run', { name: command.name }), under: visible(command.line), to: () => runQuick({ projectId, chatId }, command) })),
  ];
  return all.slice(0, isLooking ? undefined : 5);
}

const SavedSchema = z.object({ surfaces: z.array(z.looseObject({ name: z.string(), title: z.string() })) });
/** The screens that were saved in the files of the projects, looked for once while the finder is open. */
function useSaved(projects: { id: string; missing: boolean }[]): Saved[] {
  const [saved, setSaved] = useState<Saved[]>([]);
  useEffect(() => {
    let isMeant = true;
    const open = (projectId: string, name: string) => () => {
      const surfaceId = idBeside(projectId, newId());
      // Its page says so when it does not come.
      void act({ type: 'surface-open', projectId, name, surfaceId }).then(() => go({ view: 'surface', surfaceId }), () => go({ view: 'surface', surfaceId }));
    };
    for (const { id, missing } of projects) {
      if (missing) continue;
      ask(SavedSchema, `/api/projects/${encodeURIComponent(id)}/surfaces`).then(
        ({ surfaces }) => isMeant && surfaces.length > 0 && setSaved((all) => [...all, ...surfaces.map(({ name, title }) => ({ projectId: id, name, title, open: open(id, name) }))]),
        // A project that cannot be read has none to show.
        () => {},
      );
    }
    return () => { isMeant = false; };
  }, []);
  return saved;
}

/** What can be done with the open chat, its panels, the pages of the settings and the looks: all of it is there once somebody looks for something. */
function useMore(isLooking: boolean): Doing[] {
  const [there, setThere] = useState<{ toFind: typeof toFind } | null>(null);
  const place = usePlace();
  const chatId = 'chatId' in place ? place.chatId : '';
  const chat = useChat(chatId) ?? null;
  const items = useItemsOf(chatId);
  const settings = useSettings(null);
  const agents = useAnswer(AgentsSchema, isLooking ? '/api/agents' : null).value?.agents ?? [];
  const isGuest = useGuest() !== null;
  useEffect(() => {
    // Without a line the rest is found all the same.
    if (isLooking && !there) void late(() => import('./to-find.ts')).then(setThere, () => {});
  }, [isLooking, there]);
  return isLooking && there ? there.toFind({ chat, items, agents, settings, isGuest, isThumb: isUnderThumb() }) : [];
}

function useDoings(isLooking: boolean): Doing[] {
  const [by, setBy] = useRemembered<'heat' | 'project'>('list.by', 'heat');
  const [, setAway] = useRemembered('list.away', false);
  const commands = useCommands(isLooking);
  const more = useMore(isLooking);
  return [
    { name: t('list.finder.newChat'), to: { view: 'new' } },
    { name: t('list.finder.allGoals'), to: { view: 'all' } },
    { name: t('frame.schedules'), to: { view: 'schedules' } },
    { name: t('list.archive'), to: () => setAway(true) },
    by === 'heat' ? { name: t('list.byProject'), also: t('list.orderBy'), to: () => setBy('project') } : { name: t('list.byHeat'), also: t('list.orderBy'), to: () => setBy('heat') },
    { name: t('list.finder.settings'), to: { view: 'settings' } },
    ...commands,
    ...more,
  ];
}

function Marked({ text, marks }: { text: string; marks: Hit['marks'] }) {
  const parts: ReactNode[] = [];
  let at = 0;
  for (const [from, to] of marks) {
    if (from < at) continue;
    parts.push(text.slice(at, from), <mark key={from}>{text.slice(from, to)}</mark>);
    at = to;
  }
  return <bdi>{parts}{text.slice(at)}</bdi>;
}

const goalMarks: Record<NonNullable<Hit['goal']>, MarkState> = { 'needs-you': 'asks', ready: 'ready', working: 'working', landing: 'working', done: 'done', dropped: 'failed' };
function Lead({ hit, group }: { hit: Hit; group: GroupName }) {
  if (hit.isMore) return <ChevronDown />;
  if (hit.adapter) return <Logo of={hit.adapter} />;
  if (hit.project) return <ProjectMark of={hit.project} />;
  if (hit.goal) return <Mark state={goalMarks[hit.goal]} />;
  const Sign = signs[group];
  if (Sign) return <Sign />;
  return group === 'projects' ? <Folder /> : typeof hit.to === 'function' ? <CornerDownRight /> : <ArrowRight />;
}

/** `onActive`: the id of the marked line, for the field. `takesKeys`: the keys pressed in the field come here. */
export interface HitsProps { id: string; query: string; onActive(id: string | undefined): void; takesKeys(take: (event: KeyboardEvent) => void): void; close(): void }

/** What is found for the words in the field of `finder.tsx`, which stands there before this has come. */
export function Hits({ id, query, onActive, takesKeys, close }: HitsProps) {
  const lists = useLists();
  // Their names are only looked through here, so all of them are fetched while one looks.
  useOlder({ of: 'surfaces', projectId: null }, true);
  const saved = useSaved(lists.projects);
  const doings = useDoings(query.trim() !== '');
  /** The key of the marked line; null: the first of what comes for these words. */
  const [active, setActive] = useState<string | null>(null);
  const [lastQuery, setLastQuery] = useState(query);
  if (lastQuery !== query) {
    setLastQuery(query);
    setActive(null);
  }
  const said = useSaid(query);
  const [now] = useState(Date.now);
  const [findsSecond] = useFindsSecond();
  const hasRoom = useRoomForTwo();
  // The chats begun in a terminal can be many: they are read once somebody looks for something.
  const { value: outside } = useAnswer(OutsideSchema, query.trim() ? outsideWay : null);
  const inProject = useInProject(query);
  const found = [...find(query, lists, doings, query.trim() ? said.found : nothingFound, now, saved, query.trim() ? outside?.chats : undefined, said.pages), ...inProject];
  const hits = found.flatMap((group) => group.hits);
  // What comes in the place of "more" is the next to look at.
  const [next, setNext] = useState<{ after: string | undefined; pages: number } | null>(null);
  if (next && said.pages > next.pages) {
    setNext(null);
    setActive(hits[hits.findIndex(({ key }) => key === next.after) + 1]?.key ?? null);
  }
  // Answers that come later put lines above it, and it stays the one that Enter opens.
  const at = Math.max(hits.findIndex(({ key }) => key === active), Math.min(0, hits.length - 1));
  const width = useWidth();
  const marked = hits[at]?.key ?? null;
  // Before the next key: one that comes right behind a letter would else be counted from the lines of before, and what it marked be taken back.
  useLayoutEffect(() => setActive(marked), [marked, active]);

  useEffect(() => {
    onActive(at >= 0 ? `${id}-${at}` : undefined);
    // Only the list itself is scrolled, and only by the keyboard.
    document.getElementById(`${id}-${at}`)?.scrollIntoView?.({ block: 'nearest' });
  }, [at, id]);

  /** The chat this one is, where there is room for it beside the one that is open. */
  const besideOf = (hit: Hit | undefined) => (hasRoom && hit && typeof hit.to !== 'function' && hit.to.view === 'chat' ? hit.to.chatId : null);
  const choose = (hit: Hit | undefined, inNew: boolean) => {
    if (!hit) return;
    if (hit.isMore) {
      setNext({ after: hits[hits.indexOf(hit) - 1]?.key, pages: said.pages });
      return said.goOn();
    }
    const second = inNew || findsSecond ? besideOf(hit) : null;
    if (second) {
      close();
      return openBeside(second);
    }
    if (inNew && typeof hit.to !== 'function') return void window.open(addressOf(hit.to), '_blank');
    close();
    if (typeof hit.to === 'function') hit.to();
    else go(hit.to);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const step = { ArrowDown: 1, ArrowUp: -1, PageDown: 8, PageUp: -8 }[event.key];
    if (step !== undefined && hits.length > 0) {
      event.preventDefault();
      const next = at + step;
      setActive(hits[Math.abs(step) === 1 ? (next + hits.length) % hits.length : Math.min(hits.length - 1, Math.max(0, next))]!.key);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      choose(hits[at], event.metaKey || event.ctrlKey);
    }
  };
  useLayoutEffect(() => takesKeys(onKeyDown));

  const hasKeys = useFeature('found-keys');
  const keys = useMemo(() => new Map(hasKeys ? Object.values(everywhere).map((word) => [t(word), keyFact(keyOf(word)).fact]) : []), [hasKeys]);
  let index = -1;
  const state = !query.trim() ? '' : said.state === 'looking' ? t('list.finder.looking') : said.state === 'failed' ? t('list.finder.failed') : '';
  return (
    <>
        <div className="hits" id={id} role="listbox" aria-label={t('list.finder.name')}>
          {found.map((group) => (
            <section key={group.name} role="group" aria-label={t(groupNames[group.name])}>
              <h2 aria-hidden="true">{t(groupNames[group.name])}</h2>
              <div>
                {group.hits.map((hit) => {
                  const mine = ++index;
                  const end = hit.isMore ? '' : facts((hit.places ?? 0) > 1 && t('list.finder.places', { count: hit.places! }), hit.state ?? (['chats', 'outside', 'commits', 'branches'].includes(group.name) && ago(hit.at, now)));
                  return (
                    <div
                      key={hit.key} className="hit" id={`${id}-${mine}`} role="option" aria-selected={mine === at}
                      onPointerMove={() => mine !== at && setActive(hit.key)} onClick={(event) => choose(hit, event.metaKey || event.ctrlKey)}
                      onAuxClick={(event) => event.button === 1 && choose(hit, true)}
                    >
                      <Lead hit={hit} group={group.name} />
                      <span className="name"><Marked text={hit.name} marks={hit.marks} />{hit.under.text && <small><Marked {...ledTo(hit.under, width === 'phone' ? 16 : 48)} /></small>}</span>
                      {end && <span className="end">{end}</span>}
                      {group.name === 'doings' && !end && keys.get(hit.name) && <span className="end"><Kbd>{keys.get(hit.name)!}</Kbd></span>}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
          {hits.length === 0 && said.state !== 'looking' && <p>{t('list.finder.none', { text: query.trim() })}</p>}
          {query.trim() && <ReadSoFar reading={said.found.reading} />}
        </div>
        <footer>
          <span aria-hidden="true"><Kbd>↑↓</Kbd> {t('list.finder.choose')}</span>
          <span aria-hidden="true"><Kbd>⏎</Kbd> {t('list.finder.open')}</span>
          <span aria-hidden="true"><Kbd>⌘⏎</Kbd> {t(besideOf(hits[at]) ? 'frame.openBeside' : 'list.finder.openNew')}</span>
          <span role="status">{state || (query.trim() && t('list.finder.found', { count: hits.filter(({ isMore }) => !isMore).length }))}</span>
        </footer>
    </>
  );
}
