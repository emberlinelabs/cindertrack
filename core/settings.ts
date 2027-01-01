import { isDeepStrictEqual } from 'node:util';

import type { Abilities } from '../adapters/contract.ts';
import { SkillIdSchema, WaySchema, type Level, type Way } from '../protocol/goals.ts';
import { machineOf } from '../protocol/machines.ts';
import { allSteps, asksOthers, WorkflowSchema, type Workflow } from '../protocol/workflows.ts';
import { levels } from './goals/levels.ts';

/** How a new person begins. */
export const standard: Way = {
  level: 'plain',
  workflow: null,
  ...levels.plain,
  delegation: { how: 'any', providers: [], atOnce: null },
  surfaces: true,
  holds: false,
  caps: { goal: null, chat: null },
  landing: { how: 'merge', into: null, after: null },
  tests: null,
  goOnAfter: null,
  climbs: false,
};

type Name = keyof Way;
const names = Object.keys(WaySchema.shape) as Name[];
/** They only make sense together, so a project has all of them of its own or none. */
const switches: readonly Name[] = ['level', 'workflow', 'wants', 'readFrom', 'skills', 'delegation', 'goals'];

function levelOf(way: Way): Level {
  if (way.workflow) return 'own';
  for (const [name, level] of Object.entries(levels) as [keyof typeof levels, Way][]) {
    // Whom a level may ask is the person's choice, whether it asks anybody is its own, but with nothing added that adds nothing to check.
    const sameHelpers = name === 'plain' || (way.delegation.how === 'off') === (level.delegation.how === 'off');
    if (sameHelpers && (['wants', 'readFrom', 'skills', 'goals'] as const).every((one) => isDeepStrictEqual(way[one], level[one]))) return name;
  }
  return 'own';
}

const needsAnotherChat = ({ wants, workflow }: Pick<Way, 'wants' | 'workflow'>) => wants.includes('read') || wants.includes('tried') || (workflow !== null && asksOthers(workflow));

/** Our own skills that a workflow has somebody use are switched on with it. One that was chosen now begins with those of the first level that has goals. */
function skillsWith(workflow: Workflow, { skills, workflow: before }: Pick<Way, 'skills' | 'workflow'>): Way['skills'] {
  const named = new Set([...workflow.uses, ...allSteps(workflow.steps).flatMap((step) => (step.kind === 'check' ? [...step.uses, step.does === 'read' ? 'read-again' : 'try-it'] : []))]);
  const first = before?.id === workflow.id ? skills : levels.saver.skills;
  return { ...first, ...Object.fromEntries(SkillIdSchema.options.filter((id) => named.has(id)).map((id) => [id, true])) };
}

/**
 * Changes some settings and what hangs on them. A check by another chat and delegation switched off cannot be together: what was chosen now
 * stays, the other one moves, and `moved` says which, so that a person can be told.
 */
export function changeWay(way: Way, wish: Partial<Way>): { way: Way; moved: 'delegation' | 'level' | 'wants' | null } {
  // Without its workflow it would ask for nothing at all.
  const part: Partial<Way> = wish.workflow === null && way.workflow && !wish.level && !wish.wants ? { ...wish, level: 'saver' } : wish;
  let next = { ...way, ...part };
  let moved: ReturnType<typeof changeWay>['moved'] = null;
  if (part.level && part.level !== 'own') {
    const set = levels[part.level];
    const keepsHelpers = part.level === 'plain' || (set.delegation.how !== 'off' && way.delegation.how !== 'off');
    next = { ...way, ...set, workflow: null, delegation: keepsHelpers ? way.delegation : { ...way.delegation, how: set.delegation.how }, ...part };
    if (way.delegation.how === 'off' && needsAnotherChat({ ...set, workflow: null })) moved = 'delegation';
  }
  // It says itself what is checked: nothing of a level is asked for beside it.
  if (part.workflow) next = { ...next, wants: [], goals: true, skills: skillsWith(part.workflow, way) };
  if (needsAnotherChat(next) && next.delegation.how === 'off') {
    if (part.wants || part.level || part.workflow) {
      next.delegation = { ...next.delegation, how: 'same' };
      moved = 'delegation';
    } else if (way.level === 'own' && !way.workflow) {
      next.wants = next.wants.filter((kind) => kind !== 'read' && kind !== 'tried');
      moved = 'wants';
    } else {
      next = { ...next, ...levels.saver, workflow: null, delegation: next.delegation };
      moved = 'level';
    }
  }
  return { way: { ...next, level: levelOf(next) }, moved };
}

/** Tools for agents that cost tokens in every chat, whatever the level: each is there only once the person switched it on. */
export interface MoreTools {
  browser: boolean;
  simulator: boolean;
  /** Not a tool but what is asked of who has the browser: to look at a page it has changed before its turn ends. */
  looks: boolean;
}

interface Rows {
  get(scope: string, name: string): unknown;
  set(scope: string, name: string, value: unknown): void;
}

export type Settings = ReturnType<typeof settingsOn>;

export const noWorkflow = 'This workflow is not there any more. Choose another one.';

/** Under this name stands with a chat that its helpers are its own matter. */
const ownHelpers = 'own-helpers';

/** `all`, a project or a chat each hold only what they set themselves, under the name `way`. */
export function settingsOn(rows: Rows) {
  function own(scope: string): Partial<Way> {
    // Kept before goals could be switched off, it had them, and before there were workflows, it had none; without this its whole level would be lost.
    const kept = rows.get(scope, 'way') as object | null;
    const stored: Record<string, unknown> = { ...(kept && { workflow: null }), goals: true, ...kept };
    // An older version may have written it: what cannot be read falls back, and the rest stays.
    const readable = names.filter((name) => WaySchema.shape[name].safeParse(stored[name]).success);
    const whole = switches.every((name) => readable.includes(name));
    // Kept from when "Nothing added" still asked for tests.
    if (stored.level === 'plain') stored.wants = levels.plain.wants;
    return pick(stored as Partial<Way>, readable.filter((name) => whole || !switches.includes(name)));
  }
  const pick = (way: Partial<Way>, some: Name[]) => Object.fromEntries(some.map((name) => [name, way[name]])) as Partial<Way>;
  const ownMore = (scope: string) => (rows.get(scope, 'moreTools') ?? {}) as Partial<MoreTools>;
  const moreOf = (projectId: string): MoreTools => ({ browser: false, simulator: false, looks: false, ...ownMore('all'), ...ownMore(projectId) });
  const of = (projectId: string): Way => ({ ...standard, ...own('all'), ...own(projectId), ...without(projectId) });
  /** Goals, their skills and screens of an agent's own all work on folders of this computer. A project that is reached over ssh alone has none of them yet, whatever is set. */
  const without = (projectId: string): Partial<Way> => {
    const { delegation: _, ...plain } = levels.plain;
    return machineOf(projectId) === null ? {} : { level: 'plain', workflow: null, ...plain, surfaces: false, holds: false };
  };

  /** The person's own workflows. One that an older or newer version wrote and nobody here can read is passed by. */
  const workflows = (): Workflow[] => ((rows.get('all', 'workflows') ?? []) as unknown[]).flatMap((one) => { const read = WorkflowSchema.safeParse(one); return read.success ? [read.data] : []; });

  /**
   * Who may help a chat: what the person said for it alone, or else what holds for its project now, so that switching them off ends it everywhere at once.
   * How many at a time and who answers for them is never said for one chat, so that is always the project's.
   */
  function helpersOf(chatId: string, projectId: string): Way['delegation'] {
    const { delegation } = of(projectId);
    const mine = rows.get(chatId, ownHelpers) === true ? own(chatId).delegation : undefined;
    return mine ? { ...mine, atOnce: delegation.atOnce, parentAllows: delegation.parentAllows } : delegation;
  }

  return {
    workflows,
    /** The settings of a project; `all` gives the general ones. */
    of,
    /** What a project sets itself. */
    ownOf: (projectId: string) => Object.keys(own(projectId)) as Name[],
    change(scope: string, part: Partial<Way>) {
      const changed = changeWay(of(scope), part);
      const touched = names.filter((name) => name in part);
      const some = touched.some((name) => switches.includes(name)) ? [...new Set([...touched, ...switches])] : touched;
      rows.set(scope, 'way', { ...own(scope), ...pick(changed.way, some) });
      return changed;
    },
    /** The project follows the general setting again; one switch takes the others of its level with it. */
    giveBack(projectId: string, name: Name): void {
      const goes = switches.includes(name) ? switches : [name];
      const left = names.filter((one) => one in own(projectId) && !goes.includes(one));
      rows.set(projectId, 'way', left.length > 0 ? pick(own(projectId), left) : null);
    },
    /**
     * To be called when a chat begins: another set of tools or skills in the middle would throw its prompt cache away. A chat that is to have
     * a level of its own is fixed before it begins, and that stays.
     */
    fix(chatId: string, projectId: string, level?: Level, workflow?: Workflow): void {
      if (rows.get(chatId, 'way')) return;
      const chosen = workflow ? { workflow } : level && { level };
      const way = chosen ? changeWay(of(projectId), chosen).way : of(projectId);
      rows.set(chatId, 'way', pick(way, [...switches, 'surfaces']));
      rows.set(chatId, 'moreTools', moreOf(projectId));
      if (chosen) rows.set(chatId, ownHelpers, true);
    },
    /** From now on the goals of this chat take this way. Whom it may call changes with that for itself alone. */
    follow(chatId: string, projectId: string, to: Workflow | Level): void {
      const delegation = helpersOf(chatId, projectId);
      const { way } = changeWay({ ...of(projectId), ...own(chatId), delegation }, typeof to === 'string' ? { level: to } : { workflow: to });
      rows.set(chatId, 'way', { ...own(chatId), ...pick(way, [...switches]) });
      if (way.delegation.how !== delegation.how) rows.set(chatId, ownHelpers, true);
    },
    /** The person lets one chat have these helpers. One of a level that has none goes up to the first that has some. */
    allowHelpers(chatId: string, projectId: string, delegation: Way['delegation']): void {
      const { way } = changeWay({ ...of(projectId), ...own(chatId) }, { delegation });
      const next = way.level === 'own' && own(chatId).level === 'saver' ? changeWay(way, { level: 'balanced' }).way : way;
      rows.set(chatId, 'way', { ...own(chatId), ...pick(next, [...switches]) });
      rows.set(chatId, ownHelpers, true);
    },
    /**
     * What a person sets as a goal has to show that it is reached. A chat to which nothing is added goes up to the first level that asks for tests. One with
     * switches of its own keeps them and gets the tests: there is no switch for those, so nobody has ever switched them off.
     */
    askForTests(chatId: string, projectId: string): void {
      const way = { ...of(projectId), ...own(chatId) };
      if (way.wants.includes('tests')) return;
      const isPlain = way.level === 'plain';
      const { way: next } = changeWay(way, isPlain ? { level: 'saver' } : { wants: ['tests', ...way.wants] });
      rows.set(chatId, 'way', { ...own(chatId), ...pick(next, [...switches]) });
      if (isPlain) rows.set(chatId, ownHelpers, true);
    },
    helpersOf,
    /** The switches a chat began with, and everything else as it is now. */
    ofChat: (chatId: string, projectId: string): Way => ({ ...of(projectId), ...own(chatId), ...without(projectId) }),
    /** The tools beside those of the goals, for `all` or a project. */
    moreOf,
    /** Those a chat began with. */
    moreOfChat: (chatId: string, projectId: string): MoreTools => ({ ...moreOf(projectId), ...ownMore(chatId) }),
  };
}

/** The agents that start helpers of their own although delegation is off. Without goals every agent may, so none is named. */
export function helpersLeftOn(way: Way, agents: { label: string; abilities: Pick<Abilities, 'ownHelpers'> }[]): string[] {
  if (way.delegation.how !== 'off' || !way.goals) return [];
  return agents.filter(({ abilities }) => abilities.ownHelpers === 'always-on').map(({ label }) => label);
}
