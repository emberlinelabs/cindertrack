import { z } from 'zod';
import { GoalLineSchema, type GoalLine } from '../../protocol/goals.ts';
import { farId, machineOf } from '../../protocol/machines.ts';
import { SurfaceLineSchema, type SurfaceLine } from '../../protocol/surfaces.ts';
import { ChatLineSchema, ProjectLineSchema, ServerFrameSchema, type ChatLine, type ClientFrame, type ListPart, type ProjectLine, type ServerFrame, type Spot, type Stand } from '../../protocol/wire.ts';
import type { Lists, Which } from '../live/ports.ts';

type ListsFrame = Extract<ServerFrame, { type: 'lists' }>;
/** What was known last, on the disk. */
const KeptSchema = z.object({ projects: z.array(ProjectLineSchema), chats: z.array(ChatLineSchema), goals: z.array(GoalLineSchema), surfaces: z.array(SurfaceLineSchema).default([]) });

/** An id as a machine gives its own things. One with a machine of its own in front comes from a third one: no way leads there through this one. */
const isPlain = (id: string) => /^[a-zA-Z0-9_-]{1,64}$/.test(id);
const most = 20_000;

export const farProject = (machine: string, project: ProjectLine): ProjectLine => ({ ...project, id: farId(machine, project.id) });
export const farChat = (machine: string, chat: ChatLine): ChatLine => ({
  ...chat, id: farId(machine, chat.id), projectId: farId(machine, chat.projectId), parentChatId: chat.parentChatId && farId(machine, chat.parentChatId),
  ...(chat.helper && { helper: { ...chat.helper, goalId: chat.helper.goalId && farId(machine, chat.helper.goalId) } }),
  ...(chat.cameFrom && { cameFrom: { ...chat.cameFrom, chatId: farId(machine, chat.cameFrom.chatId) } }),
});
export const farGoal = <T extends GoalLine>(machine: string, goal: T): T => ({
  ...goal, id: farId(machine, goal.id), projectId: farId(machine, goal.projectId), leadChatId: farId(machine, goal.leadChatId),
});
const farSurface = (machine: string, surface: SurfaceLine): SurfaceLine => ({
  ...surface, id: farId(machine, surface.id), projectId: farId(machine, surface.projectId), chatId: surface.chatId && farId(machine, surface.chatId), goalId: surface.goalId && farId(machine, surface.goalId),
});

/** An older core tells everything at once, and says nothing of `next`. */
const partsAfter = (next: Spot | null | undefined): ListPart[] =>
  next === undefined ? [] : (['chats', 'away', 'goals', 'surfaces'] as const).slice(next ? 0 : 1).map((of) => ({ of, projectId: null }));
export const nothing = (): Which => ({ projects: [], chats: [], goals: [], surfaces: [] });
const kinds = ['projects', 'chats', 'goals', 'surfaces'] as const;

/**
 * What one machine said of its projects, chats, goals and surfaces, with ids that are ours. It says so itself; here nothing is decided by it.
 * shortcut: a surface that is a page of its agent's own HTML is left out, for its address is one of the other core; to be passed on when somebody misses it.
 */
export function createFarLists(machine: string) {
  const kept = { projects: new Map<string, ProjectLine>(), chats: new Map<string, ChatLine>(), goals: new Map<string, GoalLine>(), surfaces: new Map<string, SurfaceLine>() };
  /** What is still to be asked for of the older parts, and what was told since its lists began anew. Null: all of it is here. */
  let toCome: { parts: ListPart[]; after: Spot | null; told: Set<string> } | null = null;
  let stand: Stand | undefined;
  const count = () => kinds.reduce((sum, kind) => sum + kept[kind].size, 0);

  return {
    /** What has changed; null: that is more than anybody has. */
    take(frame: ListsFrame): Which | null {
      const changed = nothing();
      const lines = {
        projects: frame.projects.filter(({ id }) => isPlain(id)).map((one) => farProject(machine, one)),
        chats: frame.chats.filter(({ id, projectId, parentChatId }) => isPlain(id) && isPlain(projectId) && (parentChatId === null || isPlain(parentChatId))).map((one) => farChat(machine, one)),
        goals: frame.goals.filter(({ id, projectId, leadChatId }) => isPlain(id) && isPlain(projectId) && isPlain(leadChatId)).map((one) => farGoal(machine, one)),
        surfaces: (frame.surfaces ?? []).filter(({ id, projectId, chatId, goalId, kind }) => kind === 'drawing' && [id, projectId, chatId ?? id, goalId ?? id].every(isPlain)).map((one) => farSurface(machine, one)),
      };
      for (const kind of kinds) {
        const mine = kept[kind] as Map<string, { id: string }>;
        for (const id of frame.gone.map((one) => farId(machine, one))) if (mine.delete(id)) changed[kind].push(id);
        for (const line of lines[kind]) {
          // The whole list after a lost line is mostly what is known.
          if (JSON.stringify(mine.get(line.id)) === JSON.stringify(line)) continue;
          mine.set(line.id, line);
          changed[kind].push(line.id);
        }
      }
      stand = frame.stand ?? stand;
      if (frame.whole) toCome = { parts: partsAfter(frame.next), after: frame.next ?? null, told: new Set() };
      if (toCome) {
        for (const kind of kinds) for (const { id } of lines[kind]) toCome.told.add(id);
        if (frame.older?.next) toCome.after = frame.older.next;
        else if (frame.older) [toCome.parts, toCome.after] = [toCome.parts.slice(1), null];
        // Only now it is known what is not there any more: until then the last one stands.
        if (toCome.parts.length === 0) {
          for (const kind of kinds) for (const id of kept[kind].keys()) if (!toCome.told.has(id) && kept[kind].delete(id)) changed[kind].push(id);
          toCome = null;
        }
      }
      return count() > most ? null : changed;
    },
    /** What to ask for next, until all of it is here. */
    wants: (): Extract<ClientFrame, { type: 'older' }> | null => toCome && { type: 'older', ...toCome.parts[0]!, after: toCome.after },
    /** From where a new line can go on; none while something is missing. */
    known: (): Stand | undefined => (toCome ? undefined : stand),
    lists(which?: Which): Lists {
      const of = <T>(all: Map<string, T>, ids?: string[]): T[] => (ids ? ids.flatMap((id) => all.get(id) ?? []) : [...all.values()]);
      return { projects: of(kept.projects, which?.projects), chats: of(kept.chats, which?.chats), goals: of(kept.goals, which?.goals), surfaces: of(kept.surfaces, which?.surfaces) };
    },
    all: (): Which => ({ projects: [...kept.projects.keys()], chats: [...kept.chats.keys()], goals: [...kept.goals.keys()], surfaces: [...kept.surfaces.keys()] }),
    /** What `lists` gave an earlier core. */
    bringBack(value: unknown): void {
      const known = KeptSchema.safeParse(value).data;
      for (const kind of kinds) for (const line of known?.[kind] ?? []) if (machineOf(line.id) === machine) (kept[kind] as Map<string, { id: string }>).set(line.id, line);
    },
  };
}

/** A frame as another core of the same protocol sends it. `unknown`: a word of a newer one, to be passed over. Null: nonsense. */
export function readFrame(data: string): ServerFrame | 'unknown' | null {
  let said;
  try {
    said = JSON.parse(data);
  } catch {
    return null;
  }
  if (typeof said?.type !== 'string') return null;
  if (!ServerFrameSchema.options.some((one) => one.shape.type.value === said.type)) return 'unknown';
  return ServerFrameSchema.safeParse(said).data ?? null;
}
