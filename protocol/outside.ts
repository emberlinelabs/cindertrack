import { z } from 'zod';

/** What a list shows of a chat that was begun in the agent's own program. */
export const OutsideLineSchema = z.object({
  adapter: z.string(),
  /** The agent's own id of it. */
  id: z.string(),
  title: z.string().nullable(),
  folder: z.string(),
  /** Its folder is gone: it can be read, and not gone on with. */
  missing: z.boolean(),
  branch: z.string().nullable(),
  createdAt: z.number(),
  changedAt: z.number(),
  /** Somebody has it open over there: for certain, or perhaps, because it grew within the last minutes. */
  open: z.enum(['open', 'maybe']).nullable(),
});
export type OutsideLine = z.infer<typeof OutsideLineSchema>;

/** An agent whose chats could not be read when they were last looked for. What was known of them stays listed. */
const OutsideTroubleSchema = z.object({ adapter: z.string(), label: z.string(), why: z.string() });
export type OutsideTrouble = z.infer<typeof OutsideTroubleSchema>;

/** `GET /api/outside`: the newest first. */
export const OutsideSchema = z.object({ chats: z.array(OutsideLineSchema), troubles: z.array(OutsideTroubleSchema).default([]) });

/**
 * How many chats from before are read, for the search and for the numbers: in the background, bit by bit. `left`: they will not be, until somebody opens them.
 * `agents`: of those, the ones only their agent itself could tell, which is not started for this; the files of the others are gone, too large, or cannot be read.
 */
export const ReadSoFarSchema = z.object({
  read: z.number().int(), all: z.number().int(), left: z.number().int(),
  agents: z.array(z.object({ label: z.string(), count: z.number().int() })).default([]),
  /** The computer has enough to do just now, so it is not gone on with. */
  waits: z.boolean().default(false),
});
export type ReadSoFar = z.infer<typeof ReadSoFarSchema>;
