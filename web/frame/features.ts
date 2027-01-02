import { useSyncExternalStore } from 'react';
import { onWorn, wornNow } from './look.ts';
import type { Shape } from './shape.ts';

/** What a shape may have beyond its looks, each taken from the original it was drawn after. The data of all of them is there for every shape. */
export type Feature =
  /** What fills the context, behind the share in the message box. */
  | 'context'
  /** What runs and what waits for the person, in the head of every page. */
  | 'now'
  /** What became of the chats while nobody was there, on the page of a new chat. */
  | 'away'
  /** In Flow: where the time went, what decided the end, each step and each turn with its length. */
  | 'flow-views'
  /** In the statistics: who used it, the cache, the tools by day, and any days one likes. */
  | 'figures'
  /** Above the worktrees: the files that several of them change. */
  | 'overlap'
  /** Beside the changes: what each turn changed, and the way back to before it. */
  | 'by-turn'
  /** In the chat, above the opened work of a turn: on what its time went. */
  | 'turn-sum'
  /** In the tray over the message box: a square for each subagent of the turn, with those that came home. */
  | 'grid'
  /** On the page of a goal: who had it in each round, and what came of it. */
  | 'loop'
  /** On the page of a schedule: its last runs side by side. */
  | 'run-line'
  /** In the finder: the key beside what has one. */
  | 'found-keys';

/**
 * The one place that says which shape has what: to give one to another shape, add its name here. All others are as they were without it, and fetch
 * nothing of it (`own.tsx`).
 */
export const featuresOf: Partial<Record<Shape, readonly Feature[]>> = {
  affect: ['context', 'now', 'away', 'flow-views', 'figures', 'overlap', 'by-turn', 'turn-sum', 'grid', 'loop', 'run-line', 'found-keys'],
};

export const hasFeature = (feature: Feature): boolean => featuresOf[wornNow().shape]?.includes(feature) ?? false;
/** Says it anew as soon as another shape is worn, or tried on. */
export const useFeature = (feature: Feature): boolean => useSyncExternalStore(onWorn, () => hasFeature(feature));
