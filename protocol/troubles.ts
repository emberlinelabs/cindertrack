import { z } from 'zod';

/** `GET /api/troubles`: what is amiss with the data itself and waits for the person. Most of the time it is all empty. */
export const TroublesSchema = z.object({
  /** Values that were sealed with a key that is gone: they have to be entered again. */
  lost: z.array(z.discriminatedUnion('of', [
    z.object({ of: z.literal('agent'), id: z.string(), label: z.string(), names: z.array(z.string()) }),
    z.object({ of: z.literal('project'), id: z.string(), label: z.string(), names: z.array(z.string()) }),
    /** The key its callers sign with. */
    z.object({ of: z.literal('schedule'), id: z.string(), label: z.string() }),
  ])),
  /** The disk with the data has no room left: nothing new can be kept until there is some. */
  isFull: z.boolean().default(false),
});
export type Troubles = z.infer<typeof TroublesSchema>;
