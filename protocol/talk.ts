import { z } from 'zod';

import { AgentOptionsSchema, PrintedSchema } from './commands.ts';
import { ItemSchema } from './items.ts';

/**
 * `GET /api/chats/:id/find?words=`: every row of a chat in which these words stand, oldest first, also those no page has loaded: what was
 * asked, answered and thought, commands, paths, and what tools printed. Marks of Vietnamese do not have to be typed.
 */
export const FoundInChatSchema = z.object({
  hits: z.array(z.object({
    itemId: z.string(),
    firstSeq: z.number().int(),
    kind: z.enum(['words', 'thought', 'act', 'ask', 'said']),
    /** So often they stand in it. */
    count: z.number().int(),
  })),
  /** There are more rows than are listed. */
  more: z.boolean(),
});
export type FoundInChat = z.infer<typeof FoundInChatSchema>;

/** `POST /api/loose-pages` `{ html }`: where a page out of an answer can be shown, in a closed frame and by this device only. */
export const LoosePageSchema = z.object({ address: z.string() });

/**
 * A chat as one file, which CinderTrack reads in again: `POST /api/projects/:id/take-in?chat=<the id of the new chat>`, answers `{ chatId }`.
 * It holds what a person can read, never a session of the agent: the agent begins anew and is told what was said.
 */
export const TakenOutSchema = z.object({
  format: z.literal('cindertrack-chat'),
  version: z.literal(1),
  title: z.string(),
  adapter: z.string(),
  options: AgentOptionsSchema,
  /** When it was taken out. */
  at: z.number(),
  /** All rows, oldest first. */
  items: z.array(ItemSchema),
  /** The pictures and files of its rows, by the path they stand under there. */
  files: z.array(z.object({ path: z.string(), name: z.string(), mime: z.string(), data: z.base64() })),
});
export type TakenOut = z.infer<typeof TakenOutSchema>;
export const TakenInSchema = z.object({ chatId: z.string() });

/** `GET /api/chats/:id/whole/:item?from=<byte>`: the next piece of an output that stands in its row with something cut out of it. */
export const WholePieceSchema = z.object({
  text: z.string(),
  /** Where the next piece begins; null at the end. */
  next: z.number().int().nullable(),
});
export type WholePiece = z.infer<typeof WholePieceSchema>;

/** `GET /api/chats/:id/background/:background`: what a command in the background is, and what it has printed so far. `?brief=1`: without its words, for whoever only shows `testsOver`. */
export const BehindSchema = PrintedSchema.extend({
  command: z.string(),
  /** How much of its tests is over, from 0 to 1. Left out: it runs none, or does not tell. */
  testsOver: z.number().optional(),
});
export type Behind = z.infer<typeof BehindSchema>;

/** `GET /api/chats/:id/undo/:message`: what the files of the folder would become if the chat goes back to before this message, files too. */
const LeftOutSchema = z.array(z.object({ path: z.string(), why: z.enum(['large', 'repository']), size: z.number() }));
export const UndoPlanSchema = z.discriminatedUnion('state', [
  z.object({
    state: z.literal('list'),
    rows: z.array(z.object({
      path: z.string(),
      does: z.enum(['write', 'make', 'delete']),
      added: z.number().nullable(),
      removed: z.number().nullable(),
      /** Null: only this chat's work. Otherwise the person says yes to this very file. */
      ask: z.enum(['since', 'between', 'others', 'unsure']).nullable(),
    })),
    left: LeftOutSchema,
    /** Goes along with `go-back`: this list was seen. */
    token: z.string(),
  }),
  z.object({ state: z.literal('nothing'), left: LeftOutSchema }),
  z.object({ state: z.literal('refused'), why: z.enum(['submodule', 'rules', 'filter', 'in-the-way']), files: z.array(z.string()) }),
  z.object({ state: z.literal('none'), why: z.enum(['no-repository', 'not-kept']) }),
]);
export type UndoPlan = z.infer<typeof UndoPlanSchema>;
