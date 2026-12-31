import { z } from 'zod';

/** The person's own sign-in on this computer, which the agent has also in a terminal. Every chat without an account is of this one. */
export const ownAccount = 'own';
/** Whose plan a chat uses up: the limits of each account are kept by themselves, and never added up. */
export const payerOf = (agent: string, account: string | undefined): string => (account === undefined || account === ownAccount ? agent : `${agent}@${account}`);

/** One of several sign-ins with the same agent. A person chooses among them, and no agent hears of them. */
export const AccountSchema = z.object({
  /** `ownAccount`, or an id of ours. */
  id: z.string(),
  /** As the person calls it; null: they have given the first one no name yet. */
  name: z.string().nullable(),
  /** Null: nobody knows yet. */
  signedIn: z.boolean().nullable(),
  /** As whom, such as an address; null when the agent does not say. */
  account: z.string().nullable(),
});
export type Account = z.infer<typeof AccountSchema>;

/** `POST /api/agents/:id/accounts` makes one, which is not signed in yet, and answers `{ id }`. `POST /api/agents/:id/accounts/:account` renames it, `DELETE` takes it away with its sign-in. */
export const AccountWishSchema = z.object({ name: z.string().trim().min(1).max(40) });
export const AccountMadeSchema = z.object({ id: z.string() });
