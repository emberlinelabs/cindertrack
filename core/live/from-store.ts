import type { ChatLine, Spot } from '../../protocol/wire.ts';
import type { Chats } from '../chats/chats.ts';
import { lodgersOf, moveOut } from '../chats/lodgers.ts';
import { broughtIn } from '../goals/landed.ts';
import type { Store } from '../store/open.ts';
import type { Lists, Ports, Which } from './ports.ts';

/** One part of a list: half a second on a line of 1 Mbit/s. */
const partBytes = 64 * 1024;
const few = 10;
export const fewLines = 60;
const mostSpots = 200;


/** Where the shells of a project, or of one of its goals or chats, begin. */
export const folderOf = (store: Store) => (projectId: string, { goalId, chatId }: { goalId?: string; chatId?: string }): string | null => {
  const its = goalId !== undefined ? store.goals.get(goalId) : chatId !== undefined ? store.chats.get(chatId) : undefined;
  if (its === undefined) return store.projects.list().find((project) => project.id === projectId)?.path ?? null;
  return its?.projectId === projectId ? its.folder : null;
};

/** The store as the door sees it. What an action does and what a line of a goal says is for others to know. */
export function portsOf(store: Store, others: Pick<Ports, 'act' | 'bring' | 'onNews' | 'surfaces' | 'shows' | 'isThere'> & { goalLines(ids?: string[]): Lists['goals']; /** Of what no row can tell. */ stuck?: Pick<Chats, 'stuckOf' | 'onStuck'> }): Ports {
  const { chats, projects, shown, settings, pushSubscriptions } = store;
  const { stuck } = others;
  const asItStands = (line: ChatLine): ChatLine => {
    const why = stuck?.stuckOf(line.id);
    return why ? { ...line, stuck: why } : line;
  };
  const isThere = (chatId: string) => chats.get(chatId) !== null;

  const growing = () => others.surfaces?.growingLines() ?? [];
  const lists = (which?: Which): Lists => ({
    projects: shown.projects(projects.list()).filter((project) => !which || which.projects.includes(project.id)),
    chats: shown.only(chats.lines(which?.chats)).map(asItStands),
    goals: shown.only(others.goalLines(which?.goals)),
    surfaces: shown.only([...store.surfaces.lines(which?.surfaces), ...growing().filter(({ id }) => !which || which.surfaces.includes(id))]),
  });
  /** Chats with those around them, a few at a time, until they are as much as one part may be. */
  function gather() {
    const taken = new Set<string>();
    let bytes = 0;
    return {
      ids: () => [...taken],
      isFull: () => bytes >= partBytes,
      take(ids: string[]): void {
        const fresh = [...new Set([...ids, ...chats.around(ids)])].filter((id) => !taken.has(id));
        for (const id of fresh) taken.add(id);
        if (fresh.length > 0) bytes += JSON.stringify(chats.lines(fresh)).length;
      },
    };
  }
  /** `alsoOpen`: and what is open wherever it belongs: every goal, and surfaces the person pinned. */
  function around(chatIds: string[], goalIds: string[], surfaceIds: string[], alsoOpen = false): Lists {
    const all = new Set([...chatIds, ...chats.around(chatIds)]);
    // What landed without the person is told with what is open: it waits for them too.
    const unseen = new Set(alsoOpen ? settings.ofName('landedAlone').map(({ scope }) => scope) : []);
    const goals = store.goals.list().filter((goal) => all.has(goal.leadChatId) || unseen.has(goal.id) || (alsoOpen && goal.endedAt === null)).map(({ id }) => id);
    const pinned = alsoOpen ? store.surfaces.lines().filter((line) => line.pinned && line.closedAt === null).map(({ id }) => id) : [];
    return lists({ projects: [], chats: [...all], goals: [...new Set([...goals, ...goalIds])], surfaces: [...new Set([...store.surfaces.idsOfChats([...all]), ...growing().filter(({ chatId }) => all.has(chatId!)).map(({ id }) => id), ...pinned, ...surfaceIds])] });
  }
  const everywhere = () => ({ isAway: false, projectId: null, without: shown.off() });

  return {
    lists,
    projects: () => shown.projects(projects.list()),
    living: () => chats.lines(chats.living()),
    firstLists() {
      const part = gather();
      const last = chats.spots(everywhere(), null, mostSpots);
      let told = 0;
      const tellLast = () => part.take(last.slice(told, (told += few)).map(({ id }) => id));
      // Never left out, whatever it comes to: somebody may wait for the person.
      part.take(chats.living());
      tellLast();
      const near = chats.near(Date.now());
      for (let at = 0; at < near.length && !part.isFull(); at += few) part.take(near.slice(at, at + few));
      while (told < last.length && !part.isFull()) tellLast();
      const isAll = told >= last.length && last.length < mostSpots;
      // Everything put away is not the same as nothing begun yet.
      if (part.ids().length === 0) part.take(chats.spots({ ...everywhere(), isAway: true }, null, few).map(({ id }) => id));
      return { ...around(part.ids(), [], [], true), projects: lists({ projects: projects.list().map(({ id }) => id), chats: [], goals: [], surfaces: [] }).projects, next: isAll ? null : last[Math.min(told, last.length) - 1]! };
    },
    olderLists({ of, projectId }, after) {
      if (of === 'goals') {
        const over = store.goals.list().filter((goal) => goal.endedAt !== null && !shown.off().includes(goal.projectId));
        const { some, next } = pageOf(over, after);
        return { ...lists({ projects: [], chats: some.map((goal) => goal.leadChatId), goals: some.map(({ id }) => id), surfaces: [] }), next };
      }
      if (of === 'surfaces') {
        const { some, next } = pageOf(shown.only(store.surfaces.lines()), after);
        return { projects: [], chats: [], goals: [], surfaces: some, next };
      }
      const part = gather();
      const spots = chats.spots({ ...everywhere(), isAway: of === 'away', projectId }, after, mostSpots);
      let told = 0;
      while (told < spots.length && !part.isFull()) part.take(spots.slice(told, (told += few)).map(({ id }) => id));
      const isAll = told >= spots.length && spots.length < mostSpots;
      return { ...around(part.ids(), [], []), next: isAll ? null : spots[Math.min(told, spots.length) - 1]! };
    },
    listsAround: (chatIds, goalIds, surfaceIds) => around([...chatIds, ...store.goals.list().filter(({ id }) => goalIds.includes(id)).map((goal) => goal.leadChatId)], goalIds, surfaceIds),
    cursor(chatId) {
      const chat = chats.get(chatId);
      return chat && { epoch: chat.epoch, seq: chat.seq };
    },
    rowsSince: (chatId, cursor) => (isThere(chatId) ? store.rowsSince(chatId, cursor) : null),
    rowsOf: store.rowsOf,
    olderRows: (chatId, before, limit) => (isThere(chatId) ? store.olderRows(chatId, before, limit) : null),
    limitEnds(chatId) {
      const ends = (chats.get(chatId)?.limits ?? []).filter((limit) => limit.blocked).map((limit) => limit.resetsAt);
      return ends.length === 0 || ends.includes(null) ? null : Math.max(...(ends as number[]));
    },
    deeds: store.deeds,
    brought: broughtIn(store),
    cutFrom: store.chats.cutFor,
    edits: store.edits,
    lodgers: { of: lodgersOf(store), moveOut: moveOut(store) },
    onChange(listener) {
      const off = [
        store.onChange(listener),
        stuck?.onStuck((ids) => listener({ projects: [], chats: ids, goals: [], surfaces: [], rows: [] })),
        others.surfaces?.onGrowing((ids) => listener({ projects: [], chats: [], goals: [], surfaces: ids, rows: [] })),
      ];
      return () => off.forEach((end) => end?.());
    },
    act: others.act,
    bring: others.bring,
    surfaces: others.surfaces,
    ...(others.shows && { shows: others.shows }),
    ...(others.isThere && { isThere: others.isThere }),
    onNews: others.onNews,
    devices: store.devices,
    subscriptions: pushSubscriptions,
    settings: {
      get: (name) => settings.get('all', name),
      set: (name, value) => settings.set('all', name, value),
    },
  };
}

/** The next few behind a place, the last first: by when they changed, or by `timeOf`. */
export function pageOf<Line extends { id: string; changedAt: number }>(all: Line[], after: Spot | null, timeOf: (line: Line) => number = (line) => line.changedAt): { some: Line[]; next: Spot | null } {
  const behind = all.filter((line) => !after || timeOf(line) < after.at || (timeOf(line) === after.at && line.id < after.id)).sort((a, b) => timeOf(b) - timeOf(a) || (a.id < b.id ? 1 : -1));
  const some = behind.slice(0, fewLines);
  const last = some.at(-1);
  return { some, next: last && behind.length > some.length ? { at: timeOf(last), id: last.id } : null };
}
