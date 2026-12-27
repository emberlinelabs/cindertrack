import type { ChatLine, ListPart, Spot } from '../../protocol/wire.ts';
import { fewLines, pageOf } from '../live/from-store.ts';
import type { Lists } from '../live/ports.ts';

type Part = Lists & { next: Spot | null };

const isLiving = (chat: ChatLine) => chat.state === 'asking' || chat.state === 'working' || chat.background.length > 0;
const isNear = (chat: ChatLine, now: number) => chat.unread || chat.pinned || chat.queue.length > 0 || (chat.warmUntil ?? 0) > now || (chat.sleepsUntil ?? 0) > now;

/** Lists that are all in memory, told in the same parts as those of the store. */
export function partsOf(all: Lists) {
  const byId = new Map(all.chats.map((chat) => [chat.id, chat]));
  const helpersOf = Map.groupBy(all.chats, (chat) => chat.parentChatId);

  function around(chatIds: string[], goalIds: string[], surfaceIds: string[], alsoOpen = false): Lists {
    const ids = new Set(chatIds.filter((id) => byId.has(id)));
    // A set also gives what is added while it is walked.
    for (const id of ids) {
      const up = byId.get(id)!.parentChatId;
      if (up && byId.has(up)) ids.add(up);
      for (const helper of helpersOf.get(id) ?? []) if (helper.archivedAt === null) ids.add(helper.id);
    }
    return {
      projects: [],
      chats: all.chats.filter(({ id }) => ids.has(id)),
      goals: all.goals.filter((goal) => ids.has(goal.leadChatId) || goalIds.includes(goal.id) || (alsoOpen && !isOver(goal))),
      surfaces: all.surfaces.filter((line) => ids.has(line.chatId ?? '') || surfaceIds.includes(line.id) || (alsoOpen && line.pinned && line.closedAt === null)),
    };
  }

  return {
    around,
    first(now: number): Part {
      const here = all.chats.filter(({ archivedAt }) => archivedAt === null);
      const { some, next } = pageOf(here, null);
      const marked = here.filter((chat) => isNear(chat, now)).slice(0, fewLines);
      const waits = new Set(all.goals.filter((goal) => !isOver(goal)).map((goal) => goal.leadChatId));
      const ids = [...here.filter((chat) => isLiving(chat) || waits.has(chat.id)), ...some, ...marked].map(({ id }) => id);
      return { ...around(ids, [], [], true), projects: all.projects, next };
    },
    older({ of, projectId }: ListPart, after: Spot | null): Part {
      const none: Lists = { projects: [], chats: [], goals: [], surfaces: [] };
      if (of === 'surfaces') {
        const { some, next } = pageOf(all.surfaces, after);
        return { ...none, surfaces: some, next };
      }
      if (of === 'goals') {
        const { some, next } = pageOf(all.goals.filter(isOver), after);
        return { ...none, goals: some, chats: some.flatMap((goal) => byId.get(goal.leadChatId) ?? []), next };
      }
      const chats = all.chats.filter((chat) => (chat.archivedAt !== null) === (of === 'away') && (projectId === null || chat.projectId === projectId));
      const { some, next } = of === 'away' ? pageOf(chats, after, (chat) => chat.archivedAt!) : pageOf(chats, after);
      return { ...around(some.map(({ id }) => id), [], []), next };
    },
  };
}

const isOver = ({ state }: Lists['goals'][number]) => state === 'done' || state === 'dropped';

/**
 * Two parts as one. What comes next begins where the shorter of them ended: of the other some lines are told twice, which does no harm,
 * and none is left out.
 */
export function joined(ours: Part, theirs: Part): Part {
  const [a, b] = [ours.next, theirs.next];
  const isLater = a && b && (a.at > b.at || (a.at === b.at && a.id > b.id));
  return { ...bothOf(ours, theirs), next: a && b ? (isLater ? a : b) : (a ?? b) };
}
export const bothOf = (ours: Lists, theirs: Lists): Lists => ({
  projects: [...ours.projects, ...theirs.projects], chats: [...ours.chats, ...theirs.chats], goals: [...ours.goals, ...theirs.goals], surfaces: [...ours.surfaces, ...theirs.surfaces],
});
