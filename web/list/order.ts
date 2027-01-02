import type { BackgroundItem } from '../../protocol/events.ts';
import type { GoalLine } from '../../protocol/goals.ts';
import type { OutsideLine } from '../../protocol/outside.ts';
import type { ChatLine, ProjectLine } from '../../protocol/wire.ts';
import { asksPerson, isAtWork, isUnderWay } from '../crew/state.ts';
import { treeOf } from '../crew/tree.ts';
import { languageNow } from '../words/words.ts';

const heats = ['needs', 'working', 'unseen', 'warm', 'older'] as const;
export type Heat = (typeof heats)[number];

/** A chat with all that was begun for it, however deep. It stands in the list as one. */
export interface Family {
  chat: ChatLine;
  helpers: ChatLine[];
  heat: Heat;
  /** `needs`: a question, or a goal to be looked at. What waits or works does so from here on; for the others: the last thing that happened. */
  since: number;
  /** `left`: not over, and nobody works on them. `question`: of the one that waits longest. */
  goals: { asking: number; ready: number; /** In those that are ready: what was decided without the person. */ decided?: number; working: number; left?: number; question?: string };
  helpersAsking: number;
  helpersWorking: number;
}

export type HeadName = Heat | 'pinned' | 'asleep' | 'project' | 'gone' | 'outside';
export type Entry = { key: string } & (
  | { kind: 'head'; name: HeadName; count: number; /** There are more than were told. */ isPartial?: boolean; projectId?: string; /** Left out: it cannot be folded. */ isOpen?: boolean }
  /** `fold`: it has helpers, which stand behind an arrow on its own line. */
  | { kind: 'chat'; chatId: string; isHelper: boolean; fold?: { key: string; isOpen: boolean } }
  /** Those of its helpers that are through, behind the others. */
  | { kind: 'over'; count: number; isOpen: boolean; wrong: number; unseen: number }
  /** The other models that were begun with the same words. */
  | { kind: 'compared'; id: string; count: number; isOpen: boolean }
  /** A helper of the agent's own, which has no chat. */
  | { kind: 'own-helper'; chatId: string; background: BackgroundItem; /** How many helpers it stands under. */ depth: number }
  | { kind: 'more'; count: number }
  /** Older ones the core has not told yet, of one project or of all. `isLookedAt`: they come by themselves. */
  | { kind: 'older'; projectId: string | null; isLookedAt: boolean }
  /** Among the chats that were begun in the agents' own programs and in no project: a folder of theirs. */
  | { kind: 'outside-in'; name: string; count: number }
  /** One that was begun in the agents' own programs. */
  | { kind: 'outside'; line: OutsideLine; /** Said on the line; left out where it stands under its project. */ projectId?: string }
  | { kind: 'says'; text: string }
  /** Goals that landed without the person, who has not seen them yet. */
  | { kind: 'landed'; count: number }
);

export interface View {
  by: 'heat' | 'project';
  /** What the person has opened or folded, by the key of the entry. */
  opened: Record<string, boolean>;
  onScreen: string | null;
  now: number;
  /** Whether there are older ones that were not told: of a project, or with null of any. Left out: these are all. */
  hasOlder?: (projectId: string | null) => boolean;
  /** Begun in the agents' own programs, by project. */
  outside?: ReadonlyMap<string, OutsideLine[]>;
  /** Which of them could not be read. They stand where these would. */
  troubles?: Extract<Entry, { kind: 'says' }>[];
}

const helpersShown = 5;
const perProject = 20;

export const isAsleep = (chat: ChatLine, now: number) => chat.sleepsUntil !== null && chat.sleepsUntil > now;
export const isWarm = (chat: ChatLine, now: number) => chat.warmUntil !== null && chat.warmUntil > now;
const isQueued = ({ helper }: ChatLine) => helper?.state === 'waiting';
/** Since when it has worked, its background included. One that is about to begin has not worked yet, whatever happened in it before. */
export const workingSince = (chat: ChatLine) =>
  chat.state === 'resting' && chat.background.length > 0 ? Math.min(...chat.background.map(({ since }) => since)) : (chat.since ?? (isUnderWay(chat) ? chat.helper?.beganAt : undefined) ?? (chat.isBeginning ? Date.now() : chat.changedAt));

/** Ready, and nobody has said yet that it is to land: it was not pressed, and does not land by itself. */
const isToReview = ({ state, waitsToLand, landsAt, commitsFirst }: GoalLine) => state === 'ready' && waitsToLand === undefined && landsAt === undefined && !commitsFirst;

const newestFirst = (a: ChatLine, b: ChatLine) => b.changedAt - a.changedAt || (a.id < b.id ? -1 : 1);

/** Without the archived ones. `onScreen` is being read, so what is new in it is no news. */
export function familiesOf({ chats, goals }: { chats: ChatLine[]; goals: GoalLine[] }, now: number, onScreen: string | null): Family[] {
  const there = new Map(chats.filter((chat) => chat.archivedAt === null).map((chat) => [chat.id, chat]));
  // Those that were begun with the same words stand behind the first of them.
  const firstOf = new Map<string, ChatLine>();
  for (const chat of there.values()) if (chat.compared && !((firstOf.get(chat.compared)?.createdAt ?? Infinity) <= chat.createdAt)) firstOf.set(chat.compared, chat);
  const headOf = (chat: ChatLine): ChatLine => {
    const seen = new Set([chat.id]);
    let at = chat;
    for (let up = there.get(at.parentChatId ?? ''); up; up = there.get(at.parentChatId ?? '')) {
      if (seen.has(up.id)) return chat;
      seen.add(up.id);
      at = up;
    }
    return (at.compared && firstOf.get(at.compared)) || at;
  };
  const helpers = new Map<string, ChatLine[]>();
  for (const chat of there.values()) {
    const { id } = headOf(chat);
    if (!helpers.has(id)) helpers.set(id, []);
    if (id !== chat.id) helpers.get(id)!.push(chat);
  }
  const goalsOf = Map.groupBy(goals, (goal) => goal.leadChatId);

  return [...helpers].map(([id, below]) => {
    const chat = there.get(id)!;
    const own = goalsOf.get(id) ?? [];
    const asked = below.flatMap((helper) => goalsOf.get(helper.id) ?? []).concat(own).filter((goal) => goal.state === 'needs-you' || isToReview(goal));
    const asking = below.filter(asksPerson);
    const working = below.filter((one) => isAtWork(one) && !asksPerson(one));
    const waits = [chat, ...asking].filter(asksPerson).map((one) => one.since ?? one.changedAt).concat(asked.map((goal) => goal.changedAt));
    const works = [chat, ...working].filter(isAtWork).map(workingSince);
    const heat = waits.length > 0 ? 'needs' : works.length > 0 ? 'working' : chat.unread && id !== onScreen ? 'unseen' : isWarm(chat, now) ? 'warm' : 'older';
    const since = heat === 'needs' ? Math.min(...waits) : heat !== 'working' ? chat.changedAt : chat.state === 'working' ? workingSince(chat) : Math.min(...works);
    const question = own.filter((goal) => goal.state === 'needs-you' && goal.question).sort((a, b) => a.changedAt - b.changedAt)[0]?.question?.text.trim();
    const decided = own.reduce((sum, goal) => sum + (goal.state === 'ready' ? (goal.decidedAlone ?? 0) : 0), 0);
    const count = (state: GoalLine['state']) => own.filter((goal) => goal.state === state).length;
    const ready = own.filter(isToReview).length;
    return {
      chat, helpers: below, heat, since, helpersAsking: asking.length, helpersWorking: working.length,
      goals: { asking: count('needs-you'), ready, ...(decided > 0 && { decided }), working: count('working') + count('landing') + count('ready') - ready, ...(waits.length + works.length + chat.queue.length === 0 && count('working') > 0 && { left: count('working') }), ...(question && { question }) },
    };
  });
}

/** Who waits longest leads; everywhere else the newest does. */
const inHeat = (a: Family, b: Family) =>
  heats.indexOf(a.heat) - heats.indexOf(b.heat) || (a.heat === 'needs' ? a.since - b.since : b.since - a.since) || (a.chat.id < b.chat.id ? -1 : 1);

/** Each kind in the order it stands in. */
function kindsOf(helpers: ChatLine[]) {
  const atWork = helpers.filter((one) => isAtWork(one) && !asksPerson(one));
  return {
    asking: helpers.filter(asksPerson).sort((a, b) => (a.since ?? a.changedAt) - (b.since ?? b.changedAt)),
    working: atWork.filter((one) => !isQueued(one)).sort((a, b) => workingSince(b) - workingSince(a)),
    waiting: atWork.filter(isQueued).sort((a, b) => (a.helper!.place ?? 0) - (b.helper!.place ?? 0)),
    resting: helpers.filter((one) => !isAtWork(one) && !asksPerson(one)).sort(newestFirst),
  };
}

/** How many helpers of a chat stand how, its agent's own among them. */
export interface Crew {
  count: number;
  asking: number;
  working: number;
  waiting: number;
  /** At rest, and the person has not seen it yet. */
  wrong: number;
  unseen: number;
  /** The name of the only one at work. */
  only?: string;
}
/** Undefined: it has none. */
export function crewOf({ chat, helpers }: Pick<Family, 'chat' | 'helpers'>, onScreen: string | null): Crew | undefined {
  const own = chat.background.filter(({ kind }) => kind === 'helper');
  // Other models with the same words are no helpers.
  if (helpers.length + own.length === 0 || helpers.some((one) => one.compared && one.compared === chat.compared)) return undefined;
  const { asking, working, waiting, resting } = kindsOf(helpers);
  const names = [...working, ...own].map(({ title }) => title);
  return {
    count: helpers.length + own.length, asking: asking.length, working: names.length, waiting: waiting.length, ...newsOf(resting, onScreen),
    ...(names.length === 1 && waiting.length === 0 && { only: names[0]! }),
  };
}
/** One that ended well is no news to the person: whoever began it was told. */
function newsOf(resting: ChatLine[], onScreen: string | null) {
  const news = resting.filter((one) => one.unread && one.id !== onScreen);
  return { wrong: news.filter(({ helper }) => helper?.how === 'failed' || helper?.how === 'lost').length, unseen: news.filter((one) => !one.helper).length };
}

function linesOf({ chat, helpers, heat }: Family, { opened, onScreen }: View): Entry[] {
  const line = (chatId: string, isHelper: boolean): Entry => ({ kind: 'chat', key: `chat:${chatId}`, chatId, isHelper });
  const lines = (chats: ChatLine[]) => chats.map((one) => line(one.id, true));
  const own = chat.background.filter(({ kind }) => kind === 'helper');
  if (helpers.length + own.length === 0) return [line(chat.id, false)];

  // Side by side is what they were begun for.
  const compared = chat.compared && helpers.some((one) => one.compared === chat.compared) ? chat.compared : undefined;
  const isBusy = heat === 'needs' || heat === 'working';
  // What the person folds or opens while it goes on says nothing about when it is through, and the other way round.
  const key = `${compared ? 'helpers' : isBusy ? 'busy' : 'rest'}:${chat.id}`;
  const isOpen = opened[key] ?? (compared !== undefined || isBusy);
  const { asking, working, waiting, resting } = kindsOf(helpers);
  const head: Entry[] = compared ? [line(chat.id, false), { kind: 'compared', key, id: compared, count: helpers.length + 1, isOpen }] : [{ kind: 'chat', key: `chat:${chat.id}`, chatId: chat.id, isHelper: false, fold: { key, isOpen } }];
  const onIt = (some: ChatLine[]) => lines(some.filter((one) => one.id === onScreen));
  if (!isOpen) return [...head, ...lines(asking), ...onIt([...working, ...waiting, ...resting])];

  // What is over folds behind what goes on; with nothing before it, it is what was opened.
  const isBehind = !compared && asking.length + working.length + own.length + waiting.length > 0 && resting.length > 0;
  const over = { kind: 'over', key: `over:${chat.id}`, count: resting.length, isOpen: opened[`over:${chat.id}`] ?? false, ...newsOf(resting, onScreen) } as const;
  const shown = opened[`more:${key}`] ? resting : resting.slice(0, helpersShown);
  return [
    ...head, ...lines([...asking, ...working]),
    ...treeOf(own).map(({ item: background, depth }): Entry => ({ kind: 'own-helper', key: `own:${chat.id}:${background.id}`, chatId: chat.id, background, depth })),
    ...lines(waiting),
    ...(isBehind ? [over] : []),
    ...(isBehind && !over.isOpen ? onIt(resting) : lines(shown)),
    ...((!isBehind || over.isOpen) && shown.length < resting.length ? [{ kind: 'more', key: `more:${key}`, count: resting.length - shown.length } as const] : []),
  ];
}

/**
 * Those that are at rest, ours and those from outside, by time. While older ones of ours are still to be told, one from outside that belongs
 * among them waits for them: they would push in above it.
 */
function byTime(ours: Family[], outside: OutsideLine[], isPartial: boolean): (Family | OutsideLine)[] {
  const last = !isPartial ? -Infinity : ours.length > 0 ? Math.min(...ours.map(({ chat }) => chat.changedAt)) : Infinity;
  const timeOf = (one: Family | OutsideLine) => ('chat' in one ? one.chat.changedAt : one.changedAt);
  return [...ours, ...outside.filter(({ changedAt }) => changedAt >= last)].sort((a, b) => timeOf(b) - timeOf(a));
}

/** Everything the list shows, from top to bottom. */
export function layOut(all: Family[], projects: ProjectLine[], view: View): Entry[] {
  const { opened, now, hasOlder = () => false, outside = new Map<string, OutsideLine[]>(), troubles = [] } = view;
  const awake = all.filter(({ chat }) => !isAsleep(chat, now)).sort(inHeat);
  const asleep = all.filter(({ chat }) => isAsleep(chat, now)).sort((a, b) => a.chat.sleepsUntil! - b.chat.sleepsUntil!);
  const lines = (rows: (Family | OutsideLine)[], projectOf?: ReadonlyMap<OutsideLine, string>) =>
    rows.flatMap((row): Entry[] => ('chat' in row ? linesOf(row, view) : [{ kind: 'outside', key: `outside:${row.adapter}:${row.id}`, line: row, ...(projectOf && { projectId: projectOf.get(row)! }) }]));
  const fold = (name: HeadName, families: Family[]): Entry[] =>
    families.length === 0 ? [] : [{ kind: 'head', key: name, name, count: families.length, isOpen: opened[name] ?? false }, ...(opened[name] ? lines(families) : [])];

  if (view.by === 'heat') {
    const isPinned = ({ chat, heat }: Family) => chat.pinned && heat !== 'needs';
    const group = (name: HeadName, families: Family[]): Entry[] => (families.length === 0 ? [] : [{ kind: 'head', key: name, name, count: families.length }, ...lines(families)]);
    const of = (heat: Heat) => group(heat, awake.filter((family) => family.heat === heat && !isPinned(family)));
    const projectOf = new Map([...outside].flatMap(([projectId, its]) => its.map((line) => [line, projectId] as const)));
    const resting = byTime(awake.filter((family) => family.heat === 'older' && !isPinned(family)), [...projectOf.keys()], hasOlder(null));
    const older: Entry[] = resting.length === 0 ? troubles : [{ kind: 'head', key: 'older', name: 'older', count: resting.length, ...(hasOlder(null) && { isPartial: true }) }, ...troubles, ...lines(resting, projectOf)];
    return [...of('needs'), ...group('pinned', awake.filter(isPinned).sort((a, b) => b.chat.createdAt - a.chat.createdAt || (a.chat.id < b.chat.id ? -1 : 1))), ...heats.slice(1, -1).flatMap(of), ...older, ...(hasOlder(null) ? [{ kind: 'older', key: 'older:all', projectId: null, isLookedAt: true } as const] : []), ...fold('asleep', asleep)];
  }

  const byProject = Map.groupBy(awake, ({ chat }) => chat.projectId);
  const familiesIn = (project: ProjectLine) => byProject.get(project.id) ?? [];
  const isGone = (project: ProjectLine) => project.missing && !familiesIn(project).some(({ heat }) => heat === 'needs' || heat === 'working');
  const placeOf = (project: ProjectLine) => project.place ?? Number.MAX_SAFE_INTEGER;
  // Spread out, a thousand of them would be a thousand arguments; the newest is the first.
  const lastIn = (project: ProjectLine) => Math.max(outside.get(project.id)?.[0]?.changedAt ?? 0, ...familiesIn(project).map(({ chat }) => chat.changedAt));
  const shown = projects.filter((project) => !isGone(project)).sort((a, b) => placeOf(a) - placeOf(b) || lastIn(b) - lastIn(a) || a.name.localeCompare(b.name, languageNow()));
  const shownIds = new Set(shown.map(({ id }) => id));
  return [
    ...shown.flatMap((project): Entry[] => {
      const key = `project:${project.id}`;
      const isResting = ({ chat, heat }: Family) => heat === 'older' && !chat.pinned;
      const [first, rest] = [familiesIn(project).filter((family) => !isResting(family)).sort((a, b) => Number(b.chat.pinned) - Number(a.chat.pinned)), familiesIn(project).filter(isResting)];
      const rows = [...first, ...byTime(rest, outside.get(project.id) ?? [], hasOlder(project.id))];
      const isOpen = opened[key] ?? false;
      const head: Entry = { kind: 'head', key, name: 'project', projectId: project.id, count: rows.length, isOpen, ...(hasOlder(project.id) && { isPartial: true }) };
      // Who waits for the person is told of also while the project is folded.
      if (!isOpen) return [head, ...lines(first.filter(({ heat }) => heat === 'needs'))];
      const shownRows = opened[`more:${key}`] ? rows : rows.slice(0, perProject);
      if (shownRows.length < rows.length) return [head, ...lines(shownRows), { kind: 'more', key: `more:${key}`, count: rows.length - shownRows.length }];
      // A few to begin with come by themselves; more only when they are wanted, or one project would push the next ones out of sight.
      return [head, ...lines(shownRows), ...(hasOlder(project.id) ? [{ kind: 'older', key: `older:${key}`, projectId: project.id, isLookedAt: familiesIn(project).length < perProject } as const] : [])];
    }),
    ...fold('gone', awake.filter(({ chat }) => !shownIds.has(chat.projectId))),
    ...fold('asleep', asleep),
    ...troubles,
  ];
}

/** Helpers that were put away with their parent are not told of. */
export function archivedOf(chats: ChatLine[]): ChatLine[] {
  const away = new Map(chats.filter((chat) => chat.archivedAt !== null).map((chat) => [chat.id, chat]));
  return [...away.values()].filter((chat) => !away.has(chat.parentChatId ?? '')).sort((a, b) => b.archivedAt! - a.archivedAt!);
}

/**
 * What to lay out while somebody points at the list: the families as they were when that began, though they stand elsewhere by now. Only those
 * of `own`, which the person has just changed by hand, are taken as they are, and older ones that have just been told: they stand below.
 */
export function calm(held: Family[], fresh: Family[], own: ReadonlySet<string>): Family[] {
  const isOwn = ({ chat, helpers }: Family) => own.has(chat.id) || helpers.some(({ id }) => own.has(id));
  const known = new Set(held.map(({ chat }) => chat.id));
  const last = Math.max(...held.map(({ chat }) => chat.changedAt));
  const older = fresh.filter(({ chat, heat }) => heat === 'older' && chat.changedAt < last && !known.has(chat.id));
  if (own.size + older.length === 0) return held;
  const ids = new Set([...[...held, ...fresh].filter(isOwn), ...older].map(({ chat }) => chat.id));
  return [...held.filter(({ chat }) => !ids.has(chat.id)), ...fresh.filter(({ chat }) => ids.has(chat.id))];
}
