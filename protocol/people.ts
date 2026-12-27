import { z } from 'zod';

/** The people the owner of this computer has let in, each with a CinderTrack of their own. Only the owner's core answers these addresses. */

export const PersonSchema = z.object({
  id: z.string(),
  name: z.string(),
  since: z.number(),
  /** `off`: taken off; only the folder is still there. */
  state: z.enum(['here', 'off']),
  devices: z.number().int(),
  /** Chats in which something is at work. */
  working: z.number().int(),
  /** Whether a terminal can be opened, and whether agents ask before every command. */
  terminal: z.boolean(),
  asks: z.boolean(),
  /** Projects of the owner this person may open. */
  shared: z.array(z.object({ path: z.string(), name: z.string() })),
});
export type Person = z.infer<typeof PersonSchema>;

/** `GET /api/people`. `can` false: this system cannot keep their sign-ins apart. */
export const PeopleSchema = z.object({ can: z.boolean(), people: z.array(PersonSchema) });
export type People = z.infer<typeof PeopleSchema>;

const NameSchema = z.string().trim().min(1).max(60);
/** `POST /api/people`: a code for somebody new. The person is made by whoever opens it. */
export const InviteWishSchema = z.object({ name: NameSchema, terminal: z.boolean().default(true), asks: z.boolean().default(false) });
/** `POST /api/people/:id`. `code`: another way in, for one who has no device any more. */
export const PersonWishSchema = z.discriminatedUnion('do', [
  z.object({ do: z.literal('code') }),
  z.object({ do: z.literal('name'), name: NameSchema }),
  z.object({ do: z.literal('share'), project: z.string() }),
  z.object({ do: z.literal('unshare'), path: z.string() }),
]);
export type PersonWish = z.infer<typeof PersonWishSchema>;
export const InviteSchema = z.object({ code: z.string(), until: z.number(), link: z.string(), picture: z.string() });
export type Invite = z.infer<typeof InviteSchema>;
/** `GET /api/people/:id/space`: what the folder takes; `isAll` false: it took too long to count everything. */
export const PersonSpaceSchema = z.object({ bytes: z.number(), isAll: z.boolean() });
