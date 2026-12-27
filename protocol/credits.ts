import { z } from 'zod';

/** What happens when the plan is used up: nothing, a question in the chat, or the chat goes on by itself. */
export const HowSchema = z.enum(['never', 'ask', 'self']);
export type How = z.infer<typeof HowSchema>;
const DaySchema = z.string().regex(/^\d{4}-\d\d-\d\d$/).refine((day) => !Number.isNaN(Date.parse(day)));
const money = z.number().positive().max(100_000);

/** `GET /api/credits?agent=<id>`; null: its provider sells no work by key, or nobody could count it. All money is in US dollars. */
export const CreditsSchema = z.object({
  agent: z.string(),
  how: HowSchema,
  /** The last four characters of the key; null: there is none. */
  key: z.string().nullable(),
  /** The size of the credits one was given, and the day on which they are gone. */
  given: z.number().nullable(),
  endsOn: z.string().nullable(),
  /** That day has come: nothing more is spent until another one is named. */
  isOver: z.boolean(),
  /** The most that may be spent of them. `isOwn`: the person has said so; else it is what one begins with. */
  bound: z.object({ most: z.number(), isOwn: z.boolean() }),
  /** `held`: kept free for what runs now, over what it has spent already. */
  spent: z.number(),
  held: z.number(),
  /** `refused`: the provider does not take the key any more. `empty`: it says that no credits are left. */
  trouble: z.enum(['refused', 'empty']).nullable(),
  pages: z.object({ keys: z.string(), bill: z.string(), about: z.string() }),
  /** The chats that go on so. `waits`: until others have ended their turn, because the rest does not reach for both. */
  chats: z.array(z.object({ id: z.string(), waits: z.boolean() })),
}).nullable();
export type Credits = NonNullable<z.infer<typeof CreditsSchema>>;

/** `POST /api/credits`. Null takes a value away. `again`: what the provider refused is tried once more. */
export const CreditsWishSchema = z.object({
  agent: z.string(), how: HowSchema.optional(), given: money.nullable().optional(), endsOn: DaySchema.nullable().optional(), bound: money.nullable().optional(), again: z.literal(true).optional(),
});
export type CreditsWish = z.infer<typeof CreditsWishSchema>;
/** `POST /api/credits/key`; `DELETE /api/credits/key?agent=<id>` takes it back. */
export const CreditKeySchema = z.object({ agent: z.string(), key: z.string().trim().min(1).max(500) });
