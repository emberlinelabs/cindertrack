import type { GoalLine } from '../../protocol/goals.ts';
import type { OutsideLine } from '../../protocol/outside.ts';
import type { SurfaceLine } from '../../protocol/surfaces.ts';
import type { ChatLine, ProjectLine } from '../../protocol/wire.ts';
import type { FoundWords } from '../../protocol/services.ts';
import type { Place } from '../frame/place.ts';
import type { Lists } from '../live/store.ts';
import { projectOf, stateOf as stateOfOutside } from '../outside/group.ts';
import { facts, lowerFirst, t, type WordKey } from '../words/words.ts';
import { fit, wordsOf, type Mark } from './match.ts';
import { familiesOf, isAsleep } from './order.ts';

export type GroupName = 'chats' | 'goals' | 'surfaces' | 'projects' | 'doings' | 'outside' | InProject;
/** Of the project one is in, and always under all the others (`in-project.ts`). */
export type InProject = 'files' | 'commits' | 'branches';
export interface Hit {
  key: string;
  name: string;
  marks: Mark[];
  /** The second line: what tells it from another one of that name, or the words that were found. */
  under: { text: string; marks: Mark[] };
  /** At the end: how it stands, else when something last happened. */
  state?: string;
  adapter?: string | undefined;
  /** It is one. */
  project?: ProjectLine;
  goal?: GoalLine['state'];
  /** Where it goes; or what it does. */
  to: Place | (() => void);
  worth: number;
  at: number;
  /** In how many places of it the words stand. */
  places?: number | undefined;
  /** No find, but the way to the next ones. */
  isMore?: boolean;
}
export interface Found {
  name: GroupName;
  hits: Hit[];
}
export interface Doing {
  name: string;
  /** Other words one may look for it by. */
  also?: string;
  /** What it does, in full: the line of a command. */
  under?: string;
  /** What it belongs to, for whoever reads it. It is not found by that: the name of a chat would bring all that can be done with it. */
  of?: string;
  to: Hit['to'];
}

/** A screen in the project's own files, saved by whatever agent. */
export interface Saved {
  projectId: string;
  name: string;
  title: string;
  open: () => void;
}

const most: Record<Exclude<GroupName, InProject>, number> = { chats: 20, goals: 8, surfaces: 8, projects: 8, doings: 12, outside: 12 };
const goalStates: Record<GoalLine['state'], WordKey> = { 'needs-you': 'goal.groups.needsYou', ready: 'goal.groups.ready', working: 'goal.groups.working', landing: 'goal.groups.working', done: 'goal.groups.done', dropped: 'goal.dropped' };
const byWorth = (a: Hit, b: Hit) => b.worth - a.worth || b.at - a.at;

/** The names that are here are looked through at once; the core is asked for older ones and for what was said in the chats, which come as `said`. `pages`: so often more of them were asked for. */
export function find(query: string, { chats: all, goals, surfaces, projects }: Lists, doings: Doing[], said: FoundWords, now: number, saved: Saved[] = [], outside: OutsideLine[] = [], pages = 1): Found[] {
  const chats = all.filter(({ isBeside }) => !isBeside);
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const inProject = (id: string) => projectNames.get(id) ?? '';
  const hitOf = (key: string, name: string, beside: string, more: Pick<Hit, 'to' | 'at'> & Partial<Hit>, also = ''): Hit => ({ key, name, under: { text: beside, marks: [] }, ...fit(query, name, `${beside} ${also}`), ...more });
  const stateOf = (chat: ChatLine) => (chat.archivedAt !== null ? t('list.finder.away') : isAsleep(chat, now) ? t('list.finder.asleep') : undefined);
  const chatHit = (chat: ChatLine) => {
    const state = stateOf(chat);
    return hitOf(`chat ${chat.id}`, chat.title, inProject(chat.projectId), { to: { view: 'chat', chatId: chat.id }, at: chat.changedAt, adapter: chat.adapter, ...(state && { state }) }, chat.branch ?? '');
  };
  const chatOf = new Map(chats.map((chat) => [chat.id, chat]));
  const surfaceHit = ({ id, title, madeBy, chatId, projectId, changedAt, closedAt }: SurfaceLine) =>
    hitOf(`surface ${id}`, title, facts(chatId && chatOf.get(chatId)?.title, inProject(projectId)), { to: { view: 'surface', surfaceId: id }, at: changedAt, adapter: madeBy, ...(closedAt !== null && { state: t('surface.closedOnes').toLocaleLowerCase() }) });

  if (wordsOf(query).length === 0) {
    const families = familiesOf({ chats, goals }, now, null).filter(({ chat }) => !isAsleep(chat, now));
    const waiting = families.filter(({ heat }) => heat === 'needs').sort((a, b) => a.since - b.since);
    const others = families.filter(({ heat }) => heat !== 'needs').sort((a, b) => b.chat.changedAt - a.chat.changedAt);
    const first = [...waiting, ...others].slice(0, 8).map(({ chat, heat }) => ({ ...chatHit(chat), ...(heat === 'needs' && { state: lowerFirst(t('goal.groups.needsYou')) }) }));
    const pinned = surfaces.filter((line) => line.pinned && line.closedAt === null).map(surfaceHit).sort(byWorth).slice(0, most.surfaces);
    return keep([{ name: 'chats', hits: first }, { name: 'surfaces', hits: pinned }, { name: 'doings', hits: doings.map((one, index) => hitOf(`do ${facts(one.name, one.under)}`, one.name, one.under ?? '', { to: one.to, at: -index })) }]);
  }

  const best = (name: keyof typeof most,hits: Hit[]): Hit[] => hits.filter(({ worth }) => worth > 0).sort(byWorth).slice(0, most[name]);
  const goalIds = new Set(goals.map(({ id }) => id));
  /** The core found it, so it stands here however this page would judge it. */
  const found = (hit: Hit): Hit => ({ ...hit, worth: Math.max(hit.worth, 1) });
  const olderChats = said.chats.filter(({ chatId }) => !chatOf.has(chatId)).map(({ chatId, projectId, adapter, title, archived, changedAt }) =>
    found(hitOf(`chat ${chatId}`, title.text, inProject(projectId), { to: { view: 'chat', chatId }, at: changedAt, adapter, ...(archived && { state: t('list.finder.away') }) })));
  const olderGoals = said.goals.filter(({ goalId }) => !goalIds.has(goalId)).map(({ goalId, projectId, title, changedAt }) =>
    found(hitOf(`goal ${goalId}`, title.text, inProject(projectId), { to: { view: 'goal', goalId }, at: changedAt, goal: 'done' })));
  /**
   * Names first, then what was said; a chat stands once, by its name with the best place in it below, else by that place. The last line leads to more. Names count up to a bound
   * for each page; of what was said the core has bounded that itself.
   */
  const paged = (name: 'chats' | 'outside', named: Hit[], words: Hit[], hasMore: boolean): Hit[] => {
    const own = ({ key }: Hit) => key.slice(key.indexOf(' ') + 1);
    const saidIn = new Map(words.map((hit) => [own(hit), hit]));
    const fitting = named.filter(({ worth }) => worth > 0).sort(byWorth);
    const names = fitting.slice(0, most[name] * pages).map((hit): Hit => {
      const place = saidIn.get(own(hit));
      return { ...hit, places: place?.places, under: place?.under ?? hit.under };
    });
    const isNamed = new Set(names.map(own));
    const more: Hit[] = hasMore || fitting.length > names.length ? [{ key: `more ${name}`, name: t('list.finder.more'), marks: [], under: { text: '', marks: [] }, to: () => {}, worth: 1, at: 0, isMore: true }] : [];
    return [...names, ...words.filter((hit) => !isNamed.has(own(hit))), ...more];
  };
  const words = said.words.map(({ chatId, itemId, title, piece, at, projectId, adapter, places }): Hit => {
    const chat = chatOf.get(chatId);
    const state = chat && stateOf(chat);
    return { key: `words ${chatId}`, name: title || inProject(projectId), marks: [], under: piece, to: { view: 'chat', chatId, itemId }, worth: 1, at, places, adapter: chat?.adapter ?? adapter, ...(state && { state }) };
  });
  const outsideNames = outside.map((line) => {
    const state = stateOfOutside(line);
    return hitOf(`outside ${line.adapter} ${line.id}`, line.title ?? t('outside.noName'), projectOf(line.folder, projects)?.name ?? line.folder, { to: { view: 'outside', adapter: line.adapter, id: line.id }, at: line.changedAt, adapter: line.adapter, ...(state && { state }) });
  });
  const outsideWords = said.outside.map(({ adapter, id, title, piece, at, places }): Hit =>
    ({ key: `words ${adapter} ${id}`, name: title ?? t('outside.noName'), marks: [], under: piece, to: { view: 'outside', adapter, id }, worth: 1, at, places, adapter }));
  const groups: Found[] = [
    { name: 'chats', hits: paged('chats', [...chats.map(chatHit), ...olderChats], words, said.more) },
    {
      name: 'goals',
      hits: best('goals', [...goals.map((goal) => hitOf(`goal ${goal.id}`, goal.title, facts(chatOf.get(goal.leadChatId)?.title, inProject(goal.projectId)), {
        to: { view: 'goal', goalId: goal.id }, at: goal.changedAt, goal: goal.state, state: lowerFirst(t(goalStates[goal.state])),
      })), ...olderGoals]),
    },
    { name: 'surfaces', hits: best('surfaces', [...surfaces.map(surfaceHit), ...saved.map((one) => hitOf(`saved ${one.projectId} ${one.name}`, one.title, inProject(one.projectId), { to: one.open, at: 0, state: t('list.finder.saved') }))]) },
    { name: 'projects', hits: best('projects', projects.filter(({ missing }) => !missing).map((project: ProjectLine) => hitOf(`project ${project.id}`, project.name, project.path, { to: { view: 'new', projectId: project.id }, at: 0, state: t('list.finder.newIn'), project }))) },
    { name: 'outside', hits: paged('outside', outsideNames, outsideWords, said.moreOutside) },
    { name: 'doings', hits: best('doings', doings.map((one, index) => hitOf(`do ${facts(one.name, one.under, one.of)}`, one.name, one.under ?? '', { to: one.to, at: -index, ...(one.of && { under: { text: one.of, marks: [] } }) }, one.also))) },
  ];
  // The group with the best hit leads; as good as another, they keep this order.
  return keep(groups.sort((a, b) => (b.hits[0]?.worth ?? 0) - (a.hits[0]?.worth ?? 0)));
}
const keep = (found: Found[]) => found.filter(({ hits }) => hits.length > 0);
