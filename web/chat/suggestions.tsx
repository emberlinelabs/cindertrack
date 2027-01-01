import { Bookmark, CircleDot, File, Folder, MessageSquare, Sparkles, Target } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';

import { SkillIdSchema } from '../../protocol/goals.ts';
import { machineOf } from '../../protocol/machines.ts';
import type { Preset } from '../../protocol/services.ts';
import { isLoose } from '../live/loose.ts';
import { useLists } from '../live/use-store.ts';
import { t } from '../words/words.ts';
import { findIssues, findNames, skillNotes, useCommands, type CommandOf } from './asked.ts';
import { matching, pathAsWords, type Token } from './suggest.ts';
import './suggestions.css';

/** A thing the app does itself, called like a command of the agent. */
export interface OwnCommand {
  name: string;
  note: string;
  run(): void;
}
interface Offer {
  id: string;
  name: string;
  note: string;
  hint?: string;
  /** Who brought it: over its like while all are shown, behind it once some were found. */
  of?: string;
  icon?: typeof File;
  /** What is written, or what is done. */
  words?: string;
  run?(): void;
  /** Done besides, once the words stand there. */
  also?(): void;
}
interface Found {
  offers: Offer[];
  isLoading: boolean;
}

const mostOthers = 3;
/** As much room as the list has round its lines. */
const rim = 4;
/** Two lines, also with less room than that: on the home page one scrolls up to them, in a chat they lie over its head. */
const leastTall = 96;
/** So long nobody types on, and GitHub is asked. */
const settled = 300;

export type Mention = { chatId: string } | { goalId: string } | { projectId: string; issue: number };
/** Other chats and goals by their titles, after the files. */
/** Only of the same computer: no other has them. */
function useOthers(token: Token | null, projectId: string, chatId: string | null, onMention: (what: Mention) => void): Offer[] {
  const { chats, goals } = useLists();
  if (token?.kind !== 'file' || token.wanted.includes('/')) return [];
  const wanted = plain(token.wanted);
  const pick = <T extends { id: string; title: string; changedAt: number }>(all: T[]) =>
    all.filter(({ id, title }) => machineOf(id) === machineOf(projectId) && plain(title).includes(wanted)).sort((a, b) => b.changedAt - a.changedAt).slice(0, mostOthers);
  return [
    ...pick(chats.filter(({ id, archivedAt }) => id !== chatId && archivedAt === null)).map(({ id, title }) => ({ id: `chat ${id}`, name: title, note: t('box.otherChat'), icon: MessageSquare, words: `@“${title}” `, also: () => onMention({ chatId: id }) })),
    ...pick(goals).map(({ id, title }) => ({ id: `goal ${id}`, name: title, note: t('goal.one'), icon: Target, words: `@“${title}” `, also: () => onMention({ goalId: id }) })),
  ];
}
const names = { file: 'box.suggestFiles', command: 'box.suggestCommands', issue: 'box.suggestIssues' } as const;
const plain = (text: string) => text.normalize('NFD').replaceAll(/\p{M}/gu, '').replaceAll(/đ/gi, 'd').toLowerCase();

/** Before the files, of which there are many. One whose agent or model is gone begins nothing, and one without a slug cannot be called. Where the slug is only an id, its name is written. */
function presetsLike(token: Token | null, presets: Preset[]): Offer[] {
  if (token?.kind !== 'file') return [];
  const wanted = plain(token.wanted);
  return presets.flatMap(({ id, name, note, slug, gone }) => (slug === undefined || gone || !(plain(name).includes(wanted) || (slug !== id && slug.includes(wanted))) ? [] : [{
    id: `preset ${id}`, name, note: note ? t('state.with', { what: t('box.presets.one'), more: note }) : t('box.presets.one'), icon: Bookmark, words: slug === id ? `@"${name}" ` : `@${slug} `,
  }]));
}

/** Our skills by how their names begin; a preset of that name is meant first. */
function skillsLike(token: Token | null, presets: Preset[]): Offer[] {
  if (token?.kind !== 'file' || !token.wanted) return [];
  const wanted = plain(token.wanted);
  return SkillIdSchema.options.filter((id) => id.startsWith(wanted) && !presets.some(({ slug }) => slug === id))
    .map((id) => ({ id: `skill ${id}`, name: id, note: t(skillNotes[id]), of: 'CinderTrack', icon: Sparkles, words: `@${id} ` }));
}

/** Older names stay until the new ones are there, so that nothing flickers under the typing. */
function useFiles(token: Token | null, projectId: string, chatId: string | null): Found {
  const [found, setFound] = useState<Found>({ offers: [], isLoading: true });
  const wanted = token?.kind === 'file' ? token.wanted : null;
  useEffect(() => {
    if (wanted === null) return setFound({ offers: [], isLoading: true });
    let isMeant = true;
    findNames(projectId, chatId, wanted).then(
      (hits) => isMeant && setFound({
        isLoading: false,
        offers: hits.map(({ path, kind }) => {
          const whole = kind === 'folder' && !path.endsWith('/') ? `${path}/` : path;
          const cut = whole.lastIndexOf('/', whole.length - 2) + 1;
          return { id: whole, name: whole.slice(cut), note: whole.slice(0, cut), icon: kind === 'folder' ? Folder : File, words: pathAsWords(whole) };
        }),
      }),
      () => isMeant && setFound({ offers: [], isLoading: false }),
    );
    return () => void (isMeant = false);
  }, [wanted, projectId, chatId]);
  return found;
}

/** Issues of the project at GitHub. Where nothing fits, or it cannot be asked, there is no list: a "#" is most often only a "#". */
function useIssues(token: Token | null, projectId: string, onMention: (what: Mention) => void): Offer[] {
  const [found, setFound] = useState<{ for: string; all: Awaited<ReturnType<typeof findIssues>> }>({ for: '', all: [] });
  const wanted = token?.kind === 'issue' && projectId !== '' && !isLoose(projectId) ? token.wanted : null;
  useEffect(() => {
    if (wanted === null) return setFound({ for: '', all: [] });
    let isMeant = true;
    const wait = setTimeout(() => void findIssues(projectId, wanted).then((all) => isMeant && setFound({ for: wanted, all }), () => {}), settled);
    return () => {
      isMeant = false;
      clearTimeout(wait);
    };
  }, [wanted, projectId]);
  if (wanted === null || !wanted.startsWith(found.for)) return [];
  return found.all.map(({ number, title }) => ({ id: `issue ${number}`, name: title, note: `#${number}`, icon: CircleDot, words: `#${number} `, also: () => onMention({ projectId, issue: number }) }));
}

function offerOf({ from, name, note, hint, whose, sent = `/${name}` }: CommandOf, agent: string): Offer {
  if (from === 'ours') return { id: `ours ${name}`, name, note, of: 'CinderTrack', words: `@${name} ` };
  const [, plugin, its = name] = /^([^:]+):(.+)$/.exec(name) ?? [];
  return { id: name, name: its, note, ...(hint && { hint }), of: plugin ?? (whose ? t(`box.from.${whose}`) : agent), words: `${sent} ` };
}
/** The nearest first: of this project, the person's, the agent's own, ours; then the plugins as they come. */
function byOrigin(offers: Offer[], agent: string): Offer[] {
  const order = [...new Set([t('box.from.project'), t('box.from.person'), agent, 'CinderTrack', ...offers.map((offer) => offer.of)])];
  return offers.toSorted((a, b) => order.indexOf(a.of) - order.indexOf(b.of));
}

export interface Suggesting {
  isOpen: boolean;
  /** For the field: the list it steers, and the line that is meant. */
  listId: string;
  activeId: string | undefined;
  /** True: the key was for the list. */
  onKey(event: KeyboardEvent): boolean;
  /** It is wanted again, though it was closed at this place. */
  open(): void;
  list: ReactNode;
}

/** The list that helps with what is being typed. The field keeps the focus; arrows choose, Enter or Tab takes, Escape closes. */
export function useSuggestions({ token, projectId, chatId, adapter, agent, own, presets, listId, onTake, onMention }: {
  token: Token | null; projectId: string; chatId: string | null; adapter: string; agent: string; own: OwnCommand[]; presets: Preset[]; listId: string;
  /** `words` null: something was done, and what was typed for it goes. `hint`: what may stand behind them. */
  onTake(token: Token, words: string | null, hint?: string): void;
  onMention(what: Mention): void;
}): Suggesting {
  const [closedAt, setClosedAt] = useState<string | null>(null);
  const files = useFiles(token, projectId, chatId);
  const others = useOthers(token, projectId, chatId, onMention);
  const issues = useIssues(token, projectId, onMention);
  const commands = useCommands(adapter, projectId, token?.kind === 'command');
  const place = token && `${token.kind} ${token.from}`;
  if (closedAt !== null && closedAt !== place) setClosedAt(null);

  let { offers, isLoading } = files;
  const named = [...presetsLike(token, presets), ...skillsLike(token, presets)];
  if (others.length + named.length > 0) offers = [...named, ...offers.slice(0, 20), ...others];
  if (token?.kind === 'issue') [offers, isLoading] = [issues, true];
  if (token?.kind === 'command') {
    isLoading = !commands;
    const theirs = new Set(commands?.map(({ name }) => name));
    // A preset of that name is meant first, as behind "@".
    const called = commands?.filter(({ from, name }) => from !== 'ours' || !presets.some(({ slug }) => slug === name)) ?? [];
    const ours = own.filter(({ name }) => !theirs.has(name)).map(({ name, note, run }) => ({ id: `own ${name}`, name, note, of: agent, run }));
    const all = [...ours.map((one) => ({ ...one, make: (): Offer => one })), ...called.map((one) => ({ ...one, make: () => offerOf(one, agent) }))];
    offers = matching(all, token.wanted).map(({ make }) => make());
    if (!token.wanted) offers = byOrigin(offers, agent);
  }
  const [chosen, setChosen] = useState<{ for: string; at: number }>({ for: '', at: 0 });
  const wanted = `${place} ${token?.wanted}`;
  const at = chosen.for === wanted ? Math.min(chosen.at, Math.max(0, offers.length - 1)) : 0;
  const isOpen = token !== null && closedAt === null && (offers.length > 0 || !isLoading);

  const take = (offer: Offer) => {
    if (offer.run) {
      onTake(token!, null);
      offer.run();
    } else {
      onTake(token!, offer.words!, offer.hint);
      offer.also?.();
    }
  };
  function onKey(event: KeyboardEvent): boolean {
    if (!isOpen || event.altKey || event.ctrlKey || event.metaKey) return false;
    if (event.key === 'Escape') setClosedAt(place);
    else if (offers.length === 0) return false;
    else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') setChosen({ for: wanted, at: (at + (event.key === 'ArrowDown' ? 1 : offers.length - 1)) % offers.length });
    else if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) take(offers[at]!);
    else return false;
    event.preventDefault();
    return true;
  }
  const empty = token?.kind === 'command' ? t('box.noCommand', { agent }) : t('box.noFile');
  return {
    isOpen, listId, onKey, open: () => setClosedAt(null),
    activeId: isOpen && offers.length > 0 ? `${listId}-${at}` : undefined,
    list: isOpen && <List id={listId} name={t(names[token.kind])} offers={offers} at={at} wanted={token.kind === 'command' ? token.wanted : null} empty={empty} onTake={take} />,
  };
}

/** What was typed lights up in the name. */
function Name({ name, wanted }: { name: string; wanted: string | null }): ReactNode {
  const from = wanted ? name.toLowerCase().indexOf(wanted.toLowerCase()) : -1;
  if (from < 0) return name;
  const to = from + wanted!.length;
  return <>{name.slice(0, from)}<mark>{name.slice(from, to)}</mark>{name.slice(to)}</>;
}

/** `wanted`: what was typed of a command, null for all else. */
function List({ id, name, offers, at, wanted, empty, onTake }: { id: string; name: string; offers: Offer[]; at: number; wanted: string | null; empty: string; onTake(offer: Offer): void }): ReactNode {
  const list = useRef<HTMLDivElement>(null);
  // `dvh` knows nothing of the keyboard of an iPhone, and what stands over the upper edge of the page is cut off and out of reach.
  useEffect(() => {
    const box = list.current;
    const page = box?.closest('.talk, .panel')?.querySelector('.talk-body, .panel-body');
    if (!box || !page) return;
    const measure = () => box.style.setProperty('--free', `${Math.max(leastTall, Math.floor(box.getBoundingClientRect().bottom - page.getBoundingClientRect().top) - rim)}px`);
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(page);
    watch.observe(box.parentElement!);
    page.addEventListener('scroll', measure, { passive: true });
    return () => { watch.disconnect(); page.removeEventListener('scroll', measure); };
  }, [offers]);
  useEffect(() => {
    const box = list.current;
    const line = box?.querySelector<HTMLElement>('[aria-selected="true"]');
    if (!box || !line) return;
    // The head of its group stays at the top, over the lines. Only the list moves: `scrollIntoView` would move the page too.
    const head = box.querySelector<HTMLElement>('.of-all')?.offsetHeight ?? 0;
    box.scrollTop = Math.min(at === 0 ? 0 : line.offsetTop - head, Math.max(box.scrollTop, line.offsetTop + line.offsetHeight + rim - box.clientHeight));
  }, [at, offers]);
  if (offers.length === 0) return <p className="suggestions empty" role="status">{empty}</p>;
  const isApart = wanted === '' && offers.some(({ of }) => of !== offers[0]!.of);
  const lineOf = (offer: Offer, index: number) => {
    const { id: its, name: called, note, hint, of, icon: Icon } = offer;
    return (
      // The press must not take the focus out of the field, nor the keyboard of a phone away. An iPhone asks that of `mousedown` alone.
      <div key={its} id={`${id}-${index}`} className="line" role="option" aria-selected={index === at} onPointerDown={(event) => event.preventDefault()} onMouseDown={(event) => event.preventDefault()} onClick={() => onTake(offer)}>
        {Icon && <Icon aria-hidden="true" />}
        <span className="name" translate="no"><bdi><Name name={called} wanted={wanted} /></bdi></span>
        <span className="says"><bdi>{note}</bdi>{hint && index === at && <code>{hint}</code>}</span>
        {wanted && of && <span className="of">{of}</span>}
      </div>
    );
  };
  return (
    <div ref={list} id={id} className="suggestions" role="listbox" aria-label={name}>
      {!isApart ? offers.map(lineOf) : [...new Set(offers.map(({ of }) => of))].map((of) => (
        <div key={of} role="group" aria-label={of}>
          <p className="of-all" aria-hidden="true"><bdi>{of}</bdi></p>
          {offers.map((offer, index) => offer.of === of && lineOf(offer, index))}
        </div>
      ))}
    </div>
  );
}
