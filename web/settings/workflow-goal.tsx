import { useLayoutEffect, useMemo, useState, type RefObject } from 'react';
import type { Goal, Proof } from '../../protocol/goals.ts';
import { wayThrough, type Facts, type Taken } from '../../protocol/way-through.ts';
import { allSteps, type Step, type StepAgent, type StepShown, type Workflow } from '../../protocol/workflows.ts';
import { agentsOf, all } from '../flow/agents.ts';
import { lasted } from '../flow/lane.tsx';
import { useFlow } from '../flow/use-flow.ts';
import { FlowCosts } from '../flow/views.tsx';
import { proofsShown } from '../goals/facts.ts';
import { useNames } from '../goals/names.ts';
import { Button } from '../parts/button.tsx';
import { Mark, type MarkState } from '../parts/mark.tsx';
import { Notice } from '../parts/notice.tsx';
import { Pane } from '../parts/pane.tsx';
import { facts, t } from '../words/words.ts';

/** What a goal has gone through of the workflow that is drawn: where it came to, what was sent back, and what it used. */

/** What the core says of each step on the way of a goal, by its id. Undefined: another workflow is drawn than the goal has, or it has a level. */
function shownIn({ workflow }: Goal, steps: Step[]): Map<string, StepShown> | undefined {
  const ids = new Set(allSteps(steps).flatMap((step) => (step.kind === 'branch' ? step.cases.map(({ id }) => id) : [step.id])));
  return workflow?.steps.every(({ id }) => id === 'own-tests' || ids.has(id)) ? new Map(workflow.steps.map((one) => [one.id, one])) : undefined;
}

/** The way a goal takes, as the core has it, else by what it changed. Null: nothing says any more which way it took. */
export function wayOf(goal: Goal, its: Pick<Workflow, 'steps'>): Taken | null {
  const { state, files, apart, proofs } = goal;
  if (state === 'dropped') return null;
  const shown = shownIn(goal, its.steps);
  const mine = [...files, ...apart.filter(({ by }) => by.length === 0)];
  if (!shown && state === 'done' && mine.length === 0) return null;
  const facts: Facts = { files: mine, hasFailed: proofs.some(({ kind, ok }) => !ok && kind !== 'missing'), said: {}, needsTests: shown?.has('own-tests') ?? false };
  if (!shown) return wayThrough(its, facts);
  // A way with steps of its own was taken if one of them stands on the way of the goal: that is asked in place of its condition.
  const asked = (steps: Step[]): Step[] => steps.map((step) => (step.kind !== 'branch' ? step : { ...step, cases: step.cases.map((one) => {
    const mine = allSteps(one.steps);
    if (!one.when || mine.length === 0) return { ...one, steps: asked(one.steps) };
    if (!shown.has(one.id)) facts.said[one.id] = mine.some((inside) => shown.has(inside.id) || (inside.kind === 'branch' && inside.cases.some(({ id }) => shown.has(id))));
    return { ...one, when: { kind: 'command', command: one.when.kind === 'command' ? one.when.command : '' }, steps: asked(one.steps) };
  }) }));
  return wayThrough({ steps: asked(its.steps) }, facts);
}

/**
 * What was shown for a step, the oldest first. `steps`: all of its workflow; a command that one of them names is not the project's tests.
 * shortcut: two steps in which any agent or a preset reads show the same, for a proof does not name its step; to be told apart once it does.
 */
export function proofsFor({ proofs, turns }: Pick<Goal, 'proofs' | 'turns'>, step: Step, steps: Step[]): Proof[] {
  const named = new Set(steps.flatMap((one) => (one.kind === 'run' && one.command !== null ? [one.command] : [])));
  const isBy = (chatId: string | null, { adapter, model }: StepAgent) => turns.some((turn) => turn.chatId === chatId && turn.adapter === adapter && (model === null || turn.model === model));
  return proofs.filter(({ kind, command, target, chatId }) => {
    switch (step.kind) {
      case 'run': return kind === 'tests' && (step.command === null ? command === undefined || !named.has(command) : command === step.command);
      case 'measure': return kind === 'measure' && command === step.command && target === step.target;
      case 'check': return kind === (step.does === 'read' ? 'read' : 'tried') && (!step.agents || step.agents.some((one) => isBy(chatId, one)));
      default: return false;
    }
  }).toSorted((one, other) => one.at - other.at);
}
/** How often a step was not met. */
export const failuresOf = (goal: Goal, step: Step, steps: Step[]): number => proofsFor(goal, step, steps).filter(({ ok }) => !ok).length;
const stateOf = ({ ok, old }: Proof): MarkState => (old ? 'unchecked' : ok ? 'passed' : 'failed');
const wordOf = ({ ok, old }: Proof): string => t(old ? 'goal.isOld' : ok ? 'goal.isProven' : 'goal.isRed');

/** At the foot of the card of a step. Nothing where nothing of it is known. */
export function Seen({ goal, step, steps }: { goal: Goal; step: Step; steps: Step[] }) {
  const its = proofsFor(goal, step, steps);
  const last = its.at(-1);
  // Of several agents one may have said yes and another no: the core knows what holds.
  const isRed = shownIn(goal, steps)?.get(step.id)?.state === 'failed';
  const said = last && (isRed ? { ...last, ok: false, old: false } : last);
  const took = its.length > 0 && step.kind === 'check' ? tookBy(goal, new Set(its.map(({ chatId }) => chatId))) : 0;
  const failures = failuresOf(goal, step, steps);
  return said ? <span className="workflow-seen"><Mark state={stateOf(said)} /><small>{facts(wordOf(said), failures > 0 && t('settings.flow.failedTimes', { count: failures }), took > 0 && lasted(took))}</small></span> : null;
}

const tookBy = ({ turns }: Goal, chats: Set<string | null>) => turns.filter(({ chatId }) => chats.has(chatId)).reduce((sum, { took }) => sum + took, 0);
/** How long it was worked on: by whoever plans, by those who build, or by all (`who` null). */
export function Took({ goal, who }: { goal: Goal; who: 'plan' | 'build' | null }) {
  const makers = goal.turns.filter(({ role, chatId }) => role === 'maker' && (who === null || (chatId === goal.leadChatId) === (who === 'plan')));
  const took = tookBy(goal, new Set(makers.map(({ chatId }) => chatId)));
  return took > 0 ? <span className="workflow-seen"><small>{lasted(took)}</small></span> : null;
}

/** Over the settings of a step: each time it was shown, in the order it happened. */
export function SeenList({ goal, step, steps }: { goal: Goal; step: Step; steps: Step[] }) {
  const nameOf = useNames();
  const shown = proofsFor(goal, step, steps);
  if (shown.length === 0) return null;
  return (
    <ol className="workflow-seen-list" aria-label={t('settings.flow.thisGoal')}>
      {shown.map((proof) => <li key={proof.id}><Mark state={stateOf(proof)} label={wordOf(proof)} /><span>{proofsShown({ ...goal, proofs: [proof], round: proof.round }, nameOf)[0]!.name}</span><small>{t('goal.round', { round: proof.round })}</small></li>)}
    </ol>
  );
}

/** Under the flow: what each turn of the goal used. */
export function GoalCosts({ goal }: { goal: Goal }) {
  const { flow, error, again } = useFlow(goal.leadChatId, goal.id);
  const agents = useMemo(() => (flow ? agentsOf(flow, all, flow.at, new Set()) : []), [flow]);
  if (error) return <div className="workflow-costs"><Notice level="trouble" answers={<Button label={t('state.tryAgain')} onPress={again} />}>{t('flow.failed', { why: error.message })}</Notice></div>;
  if (agents.length === 0) return null;
  return <div className="workflow-costs"><Pane name={t('path.views.costs')}><FlowCosts agents={agents} /></Pane></div>;
}

/** `to`: the step it is given back from. `isDone`: that has happened; else it is only what would. */
export interface Back { from: string; words: string; isDone: boolean }
interface Line { from: string; side: 'start' | 'end'; way: string; x: number; y: number }
/** From one line to the next, so that the words on one do not lie on the other, and from a step to the words over it. */
const apart = 52;
const over = 20;
const turn = 10;

/** What goes back to whoever works, as a line beside the steps: outside of all it passes, and a later one outside of those before it. `order`: of all steps, for two that change places change no size. */
export function Backs({ sheet, zoom, to, backs, order }: { sheet: RefObject<HTMLElement | null>; zoom: number; to: string; backs: Back[]; order: string }) {
  const [lines, setLines] = useState<Line[]>([]);
  const wanted = backs.map(({ from }) => from).join(' ');
  useLayoutEffect(() => {
    const element = sheet.current!;
    let isOver = false;
    const look = () => {
      if (isOver) return;
      const its = linesIn(element, zoom, to, wanted.split(' ').filter(Boolean));
      setLines((was) => (JSON.stringify(was) === JSON.stringify(its) ? was : its));
      // A step that glides stands at its place only once it has come there.
      const gliding = element.getAnimations?.({ subtree: true }).filter(({ playState, effect }) => playState === 'running' && effect?.getTiming().iterations !== Infinity) ?? [];
      if (gliding.length > 0) void Promise.allSettled(gliding.map(({ finished }) => finished)).then(look);
    };
    const watcher = new ResizeObserver(look);
    for (const one of [element, element.firstElementChild!]) watcher.observe(one);
    look();
    return () => { isOver = true; watcher.disconnect(); };
  }, [sheet, zoom, to, wanted, order]);
  const drawn = lines.flatMap((line) => { const back = backs.find(({ from }) => from === line.from); return back ? [{ ...line, ...back }] : []; });
  if (drawn.length === 0) return null;
  return (
    // The card of each step says it too.
    <div className="workflow-backs" aria-hidden="true">
      <svg>{drawn.map(({ from, way, isDone }) => <path key={from} d={way} data-done={isDone || undefined} />)}</svg>
      {drawn.map(({ from, x, y, words, isDone }) => <span key={from} data-done={isDone || undefined} style={{ insetInlineStart: x, insetBlockStart: y }}>{words}</span>)}
    </div>
  );
}

interface Box { start: number; end: number; top: number; bottom: number }
/** A step between two others has no free side: its card alone says how often it came back. */
function linesIn(sheet: HTMLElement, zoom: number, to: string, steps: string[]): Line[] {
  const origin = sheet.getBoundingClientRect();
  const isMirrored = getComputedStyle(sheet).direction === 'rtl';
  const boxOf = (element: Element): Box => {
    const { left, right, top, bottom } = element.getBoundingClientRect();
    const [start, end] = isMirrored ? [origin.right - right, origin.right - left] : [left - origin.left, right - origin.left];
    return { start: start / zoom, end: end / zoom, top: (top - origin.top) / zoom, bottom: (bottom - origin.top) / zoom };
  };
  const cardOf = (id: string) => sheet.querySelector(`[data-step="${CSS.escape(id)}"] .workflow-card`);
  const target = cardOf(to);
  if (!target) return [];
  const goal = boxOf(target);
  const things = [...sheet.querySelectorAll('.workflow-card, .workflow-when')].map(boxOf);
  // At the middle of the sign, where its name stands.
  const mark = boxOf(target.querySelector('.workflow-sign')!);
  const sign = (mark.top + mark.bottom) / 2 - goal.top;
  const outmost = { start: Infinity, end: -Infinity };
  let met = 0;
  return steps.flatMap((id) => { const card = cardOf(id); return card ? [{ id, box: boxOf(card) }] : []; })
    .sort((one, other) => one.box.top - other.box.top)
    .flatMap(({ id, box }): Line[] => {
      const y = box.top + sign;
      const beside = things.filter((one) => one.top < y && one.bottom > y);
      const side = !beside.some(({ start }) => start < box.start - 1) ? 'start' : !beside.some(({ end }) => end > box.end + 1) ? 'end' : null;
      if (!side) return [];
      const passed = things.filter((one) => one.bottom > goal.top && one.top < box.bottom);
      const out = side === 'start' ? -1 : 1;
      const x = side === 'start' ? Math.min(outmost.start, box.start, ...passed.map(({ start }) => start)) - apart : Math.max(outmost.end, box.end, ...passed.map(({ end }) => end)) + apart;
      outmost[side] = x;
      // One further out comes in further up, or it would cross those within.
      const at = goal.bottom - ((goal.bottom - goal.top) * ++met) / (steps.length + 1);
      const way = `M${box[side]} ${y}H${x - out * turn}Q${x} ${y} ${x} ${y - turn}V${at + turn}Q${x} ${at} ${x - out * turn} ${at}H${goal[side] + out * 2}`;
      return [{ from: id, side, way, x, y: box.top - over }];
    });
}
