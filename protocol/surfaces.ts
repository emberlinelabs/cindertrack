import { z } from 'zod';
import { kinded, typed } from './tagged.ts';

/** A screen an agent made. `drawing`: parts we draw. `page`: HTML of its own in a closed frame. */
export const SurfaceLineSchema = z.object({
  kind: z.enum(['drawing', 'page']),
  id: z.string(),
  title: z.string(),
  /** Who made this version: an adapter's id. It stands in the frame around it. */
  madeBy: z.string(),
  version: z.number().int().positive(),
  changedAt: z.number(),
  closedAt: z.number().nullable(),
  pinned: z.boolean(),
  /** Its folder's name in `.cindertrack/surfaces/`, when it was kept. */
  savedAs: z.string().nullable(),
  projectId: z.string(),
  goalId: z.string().nullable(),
  /** The chat it was made in, null for one that was opened from the project's saved ones. */
  chatId: z.string().nullable(),
  /** The act (its item id) in which its agent is writing it for the first time. Nothing of it is kept yet: it is replaced or goes in a moment. */
  beingMadeIn: z.string().optional(),
});
export type SurfaceLine = z.infer<typeof SurfaceLineSchema>;

/**
 * Something the core does for a surface by itself, without the agent. A source fills `path` of the data, an action waits for a press.
 * `asked`: the person has not agreed to this command yet, word for word.
 */
export const BindingSchema = z.object({
  id: z.string(),
  /** Where a source writes, a JSON pointer; null for an action. */
  path: z.string().nullable(),
  label: z.string(),
  state: z.enum(['asked', 'refused', 'resting', 'running', 'failed']),
  does: z.discriminatedUnion('type', [
    /** `every`: seconds from one run to the next, also while nobody looks. */
    typed('command', { command: z.string(), every: z.number().optional() }),
    typed('file', { path: z.string() }),
    typed('state', { of: z.enum(['goals', 'chats', 'git', 'plan']) }),
    typed('open-file', { path: z.string() }),
    typed('begin-goal', { wish: z.string() }),
  ]),
  /** The last run: when it ended and, if it failed, what was said. */
  ran: z.object({ at: z.number(), said: z.string().optional() }).nullable(),
});
export type Binding = z.infer<typeof BindingSchema>;

/**
 * `parts` is `{ catalogId, components }` of A2UI 1.0, checked by the core; a component `Missing` stands where a piece could not be drawn. `address` is a page
 * of its own origin that only this device can open, and only in a frame, empty while there is nothing to see of it; `height` in pixels and lines to show while it loads, where its agent named them.
 */
export const SurfaceBodySchema = z.discriminatedUnion('kind', [
  kinded('drawing', { parts: z.unknown() }),
  kinded('page', { address: z.string(), height: z.number().optional(), waiting: z.array(z.string()).optional() }),
]);
export type SurfaceBody = z.infer<typeof SurfaceBodySchema>;

/** What a person can do with one. */
export const surfaceActions = [
  /** Something pressed, chosen or sent on it, for the agent. */
  typed('surface-tell', { surfaceId: z.string(), version: z.number().int(), name: z.string(), values: z.record(z.string(), z.unknown()) }),
  /** What is typed or moved on it, so that it stands on the other device too. Not told to the agent. */
  typed('surface-fill', { surfaceId: z.string(), set: z.record(z.string(), z.unknown()) }),
  typed('surface-run', { surfaceId: z.string(), bindingId: z.string() }),
  /** `command` and `every`: what the person saw, so that nothing else is agreed to. For `begin-goal` the words are its wish. */
  typed('surface-agree', { surfaceId: z.string(), bindingId: z.string(), command: z.string(), every: z.number().optional(), agreed: z.boolean() }),
  typed('surface-pin', { surfaceId: z.string(), pinned: z.boolean() }),
  typed('surface-close', { surfaceId: z.string(), closed: z.boolean() }),
  typed('surface-back', { surfaceId: z.string(), version: z.number().int().positive() }),
  typed('surface-save', { surfaceId: z.string(), name: z.string() }),
  typed('surface-open', { projectId: z.string(), name: z.string(), surfaceId: z.string() }),
] as const;

/** `whole`: throw away what you have of it. Else only what is there changed; `set` goes by JSON pointers, null takes away. */
export const surfaceFrame = typed('surface', {
  surfaceId: z.string(),
  whole: z.boolean(),
  /** 0: its agent is still writing it. Of a drawing `parts.hasRest` says then that more is to come. */
  version: z.number().int().nonnegative(),
  body: SurfaceBodySchema.optional(),
  set: z.record(z.string(), z.unknown()).optional(),
  bindings: z.array(BindingSchema).optional(),
});
