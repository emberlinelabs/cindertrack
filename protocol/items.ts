import { z } from 'zod';

import { ActSchema, AnswerSchema, AskSchema, AttachmentSchema, OutputSchema } from './events.ts';

/** Where a reader stands in a chat. `epoch` rises when the chat is taken back to an earlier place. */
export const CursorSchema = z.object({ epoch: z.number().int().nonnegative(), seq: z.number().int().nonnegative() });
export type Cursor = z.infer<typeof CursorSchema>;

const place = {
  itemId: z.string(),
  firstSeq: z.number().int(),
  /** Rises whenever the row changes: "everything after my cursor" is one comparison. */
  lastSeq: z.number().int(),
  /** Milliseconds since 1970 of the first event. */
  at: z.number(),
  /** The turn it belongs to, null for what stands between turns. */
  turnId: z.string().nullable(),
  /** The `helper` row it belongs to, for what a helper said or did. */
  parent: z.string().nullable(),
};

/** One row of a chat, as it is now. Live and reopened are the same rows. */
export const ItemSchema = z.discriminatedUnion('kind', [
  z.object({
    ...place,
    kind: z.literal('turn'),
    body: z.object({
      woken: z.boolean(),
      endedAt: z.number().nullable(),
      how: z.enum(['running', 'done', 'stopped', 'failed', 'lost']),
      error: z.object({ code: z.string(), text: z.string() }).optional(),
      /** The model that answered last, as the agent names it. */
      model: z.string().optional(),
      /** `price`: US dollars, where the provider told them for every one of these tokens. */
      used: z.object({ input: z.number(), cacheRead: z.number(), cacheWritten: z.number(), output: z.number(), price: z.number().optional() }),
      /** So many tokens were in the context after its last answer; left out: its agent does not say, or nobody noted it. */
      context: z.number().optional(),
      /** The effort that was asked for; left out: that of the agent itself, or nobody noted it. */
      effort: z.string().optional(),
      /** The agent, where it is not the one the chat has now. */
      adapter: z.string().optional(),
      /** Beside that: with which of several accounts. */
      account: z.string().optional(),
      /** A key paid for it, by the agent's own word. */
      byKey: z.boolean().optional(),
      /** When the computer slept meanwhile. */
      slept: z.array(z.object({ from: z.number(), to: z.number() })).optional(),
      /** What came of it by file, whole paths: a line that was written and taken back is in no number. Left out where others worked in the folder too, and without Git. */
      counts: z.array(z.object({
        path: z.string(), added: z.number().nullable(), removed: z.number().nullable(),
        /** Only of a file no act speaks of, which a command of this turn changed. */
        how: z.enum(['new', 'edit', 'delete', 'move']).optional(),
      })).optional(),
      /** So many files more were changed while its commands ran, by one of them or by somebody else: nobody can tell. */
      others: z.number().int().optional(),
      /** Nobody asked for anything in it: the core had the context folded (`reason: 'early'`). It is no news to anybody. */
      folds: z.literal(true).optional(),
    }),
  }),
  z.object({
    ...place,
    kind: z.literal('words'),
    body: z.object({
      who: z.enum(['agent', 'person']),
      text: z.string(),
      files: z.array(AttachmentSchema),
      /** Nobody typed it: the app wrote it for the person. */
      from: z.literal('app').optional(),
      /** The id of the message it was sent as, so that a client can take its own waiting copy away. */
      messageId: z.string().optional(),
    }),
  }),
  z.object({ ...place, kind: z.literal('thought'), body: z.object({ text: z.string() }) }),
  z.object({ ...place, kind: z.literal('act'), body: z.object({ act: ActSchema, state: z.enum(['running', 'ok', 'failed', 'refused', 'lost']), output: OutputSchema.optional(), endedAt: z.number().nullable() }) }),
  z.object({ ...place, kind: z.literal('ask'), body: z.object({ askId: z.string(), /** The act that waits for it. */ actId: z.string().optional(), ask: AskSchema, answer: AnswerSchema.nullable(), state: z.enum(['open', 'answered', 'gone']), by: z.string().nullable(), /** When it was answered, or given up. */ answeredAt: z.number().optional(), /** What this answer allowed or forbade from then on was taken back. */ undone: z.boolean().optional(), /** A rule of the person let it through, or it only read: nobody was asked. */ passed: z.boolean().optional() }) }),
  z.object({ ...place, kind: z.literal('folded'), body: z.object({ reason: z.enum(['person', 'full', 'early', 'fresh', 'cleared']), /** What the agent still knows of what stands above, in Markdown. */ summary: z.string().optional() }) }),
  z.object({ ...place, kind: z.literal('said'), body: z.object({ level: z.enum(['info', 'warning']), text: z.string(), /** What else there is to know, for whoever opens the line. */ more: z.string().optional() }) }),
]);
export type Item = z.infer<typeof ItemSchema>;
export type ItemKind = Item['kind'];
export type ItemOf<K extends ItemKind> = Extract<Item, { kind: K }>;
