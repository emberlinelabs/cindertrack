import { createElement, lazy, Suspense, useEffect, useMemo, type ComponentType, type ReactNode } from 'react';
import type { OverlapCardProps } from '../changes/overlap-card.tsx';
import type { TurnsPageProps } from '../changes/turns-page.tsx';
import type { ContextCardProps } from '../chat/context-card.tsx';
import type { TaskGridProps } from '../chat/task-grid.tsx';
import type { TurnSumProps } from '../chat/turn-sum.tsx';
import type { CostsProps, StepsProps, SumsProps } from '../flow/views.tsx';
import type { GoalLoopProps } from '../goals/goal-loop.tsx';
import type { RunLineProps } from '../schedules/run-line.tsx';
import type { FigurePanesProps } from '../stats/board/panes.tsx';
import type { OwnRangeProps } from '../stats/own-range.tsx';
import { Held } from './held.tsx';
import { useFeature, type Feature } from './features.ts';
import { late } from './late.ts';

/** The pieces that only some shapes have, by the names they are exported with. */
interface Owned {
  ContextCard: ContextCardProps;
  NowPill: object;
  AwayCard: object;
  FlowSums: SumsProps;
  FlowSteps: StepsProps;
  FlowCosts: CostsProps;
  FigurePanes: FigurePanesProps;
  OwnRange: OwnRangeProps;
  OverlapCard: OverlapCardProps;
  TurnsPage: TurnsPageProps;
  TurnSum: TurnSumProps;
  TaskGrid: TaskGridProps;
  GoalLoop: GoalLoopProps;
  RunLine: RunLineProps;
}
type Name = keyof Owned;
type Module = Partial<Record<Name, ComponentType<never>>>;
/** Everything that is on the page already goes before. */
const ahead = 1000;

const flowViews = () => late(() => import('../flow/views.tsx'));
const places: { [K in Name]: [feature: Feature, load: () => Promise<Module>] } = {
  ContextCard: ['context', () => late(() => import('../chat/context-card.tsx'))],
  NowPill: ['now', () => late(() => import('../list/now-pill.tsx'))],
  AwayCard: ['away', () => late(() => import('../start/away-card.tsx'))],
  FlowSums: ['flow-views', flowViews],
  FlowSteps: ['flow-views', flowViews],
  FlowCosts: ['flow-views', flowViews],
  FigurePanes: ['figures', () => late(() => import('../stats/board/panes.tsx'))],
  OwnRange: ['figures', () => late(() => import('../stats/own-range.tsx'))],
  OverlapCard: ['overlap', () => late(() => import('../changes/overlap-card.tsx'))],
  TurnsPage: ['by-turn', () => late(() => import('../changes/turns-page.tsx'))],
  TurnSum: ['turn-sum', () => late(() => import('../chat/turn-sum.tsx'))],
  TaskGrid: ['grid', () => late(() => import('../chat/task-grid.tsx'))],
  GoalLoop: ['loop', () => late(() => import('../goals/goal-loop.tsx'))],
  RunLine: ['run-line', () => late(() => import('../schedules/run-line.tsx'))],
};

const known = new Map<Name, ComponentType<never>>();
async function fetchPiece(name: Name): Promise<ComponentType<never>> {
  // What comes in the same file is there with it.
  if (!known.has(name)) for (const [its, piece] of Object.entries(await places[name][1]())) if (its in places) known.set(its as Name, piece);
  return known.get(name)!;
}
const find = (name: Name): ComponentType<never> => known.get(name) ?? lazy(async () => ({ default: (await fetchPiece(name)) as ComponentType<object> }));

/** Whether the shape has this piece, for the button that opens it. One it has comes before anybody presses, so that it stands there at once. */
export function useOwn(name: Name): boolean {
  const isThere = useFeature(places[name][0]);
  useEffect(() => {
    if (!isThere || known.has(name)) return;
    // Nobody has asked for it yet: a press tries again, and says what is wrong.
    const timer = setTimeout(() => void fetchPiece(name).catch(() => {}), ahead);
    return () => clearTimeout(timer);
  }, [isThere, name]);
  return isThere;
}

/**
 * A piece of a shape that has it (`features.ts`), fetched when it is first drawn. `instead`: what stands in its place in every other shape, as it always
 * did, and while the piece is on its way; left out: nothing.
 */
export function Own<K extends Name>({ is, instead = null, ...props }: { is: K; instead?: ReactNode } & Owned[K]): ReactNode {
  const isThere = useFeature(places[is][0]);
  return isThere ? <Fetched is={is} instead={instead} its={props} /> : instead;
}

function Fetched({ is, instead, its }: { is: Name; instead: ReactNode; its: object }) {
  const found = useMemo(() => find(is), [is]);
  return <Held button={null} of={is}><Suspense fallback={instead}>{createElement(found as ComponentType<object>, its)}</Suspense></Held>;
}
