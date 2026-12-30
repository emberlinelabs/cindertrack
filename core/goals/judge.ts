import type { Alone, Goal, ProofKind } from '../../protocol/goals.ts';
import { entriesOf } from '../git/own-index.ts';
import type { Settings } from '../settings.ts';
import type { GoalRow } from '../store/goals.ts';
import type { Store } from '../store/open.ts';
import { type Judged, mayLandAlone, type No, wouldHave } from './alone.ts';
import type { Goals } from './goals.ts';
import type { Landed } from './land.ts';
import { decidedIn } from './before.ts';
import { broughtBy } from './landed.ts';
import { stillMissing, wants } from './levels.ts';
import type { Sight } from './sight.ts';
import { topOf } from './tree.ts';

const month = 30 * 24 * 60 * 60_000;

/** Holds goals against the rule of their project (`alone.ts`), with all that is known of them. */
export function judgeOf({ store, settings, goals, now }: { store: Store; settings: Settings; goals: Goals; now(): number }) {
  /** So many questions it went on without an answer to, that the person has not settled since. */
  const decidedOf = (goalId: string) => decidedIn(store, goalId).length;

  /** What the rule could not know when it was written: a file that became a link or can be run now. */
  async function turnedIn(goal: GoalRow, { own, ground }: Sight): Promise<string[]> {
    const top = await topOf(goal.folder);
    const were = top !== null && ground !== null ? await entriesOf(top, ground, own.map(({ path }) => path)) : new Map();
    const isPlain = (mode: string) => mode.startsWith('100');
    return own.filter(({ path, id }) => {
      const [mode, was] = [id.split(' ')[0]!, were.get(path)?.mode as string | undefined];
      if (/^0+$/.test(mode)) return was !== undefined && !isPlain(was);
      return !isPlain(mode) || (was !== undefined && was !== mode);
    }).map(({ path }) => path);
  }

  /** The rule by which this goal may land without a press; null: it waits for one. */
  function ruleFor(goalId: string): Alone | null {
    const lands = goals.landsNow(goalId);
    // The workflow has judged by its own ways how large it may be and what it may touch.
    if (lands === 'alone') return { read: false, lines: Infinity, files: Infinity, never: [] };
    const goal = goals.get(goalId);
    const { landing } = settings.of(goal.projectId);
    // One that was given another landing than its project's is pressed by whoever gave it that.
    return lands === 'project' && landing.alone && goal.land.how === landing.how ? landing.alone : null;
  }

  return {
    mayLand: (goalId: string): boolean => ruleFor(goalId) !== null,
    /** `ignored` is asked for only when all else holds: it is the dearest to know. */
    async now(goalId: string, sight: Sight, ignored: () => Promise<Goal['ignored']>): Promise<true | No | 'off'> {
      const goal = goals.get(goalId);
      const rule = ruleFor(goalId);
      if (!rule) return 'off';
      const { proofs, missing, red = [], apart, byKey } = await goals.page(goalId, sight);
      const its: Judged = {
        missing, red, apart, proofs: proofs.filter(({ round }) => round === goal.round), files: sight.own, turned: sight.isBlind ? [] : await turnedIn(goal, sight),
        decided: decidedOf(goalId), ignored: null, isBlind: sight.isBlind, byKey: byKey !== undefined,
      };
      const first = mayLandAlone(rule, its);
      return first === true ? mayLandAlone(rule, { ...its, ignored: await ignored() }) : first;
    },

    /** Of the goals of a project that landed in the last 30 days: how many would have done so by this rule; and how many did, and were taken back. */
    lately(projectId: string, rule: Alone): { yes: number; of: number; alone: number; back: number } {
      const since = now() - month;
      const all = store.goals.list().filter((goal) => goal.projectId === projectId);
      const landed = all.filter((goal) => goal.state === 'done' && goal.endedAt! >= since && ((store.settings.get(goal.id, 'landed') as Landed | null)?.commits ?? 0) > 0);
      const judged = landed.map((goal): Judged => {
        const files = (store.settings.get(goal.id, 'files') ?? []) as Goal['files'];
        // What was old by then had been shown anew, or it would not have been ready.
        const proofs = store.proofs.ofGoal(goal.id).filter(({ round }) => round === goal.round);
        const missing: ProofKind[] = stillMissing(wants(settings.ofChat(goal.leadChatId, projectId), files), proofs);
        return { missing, red: [], proofs, files, turned: [], apart: [], decided: decidedOf(goal.id), ignored: null, isBlind: false, byKey: store.settings.get(goal.id, 'byKey') !== null };
      });
      const alone = all.flatMap((goal) => broughtBy(store, goal)).filter((round) => round.alone && round.at >= since);
      return { ...wouldHave(rule, judged), alone: alone.length, back: alone.filter(({ back }) => back).length };
    },
  };
}
