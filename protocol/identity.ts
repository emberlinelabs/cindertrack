import { z } from 'zod';

/**
 * `GET /api/projects/:id/git/identity`. `name` and `email` stand under its commits; `own`: set for this project, else they are the person's own.
 * `accounts`: those of `gh`, as `host/login`; `account`: the one chosen for this project, null for the one that is `active` in `gh`.
 */
export const IdentitySchema = z.object({
  name: z.string(),
  email: z.string(),
  own: z.object({ name: z.boolean(), email: z.boolean() }),
  gh: z.enum(['there', 'none', 'signed-out']),
  accounts: z.array(z.object({ id: z.string(), active: z.boolean() })),
  account: z.string().nullable(),
});
export type Identity = z.infer<typeof IdentitySchema>;
const plainly = z.string().trim().max(200).regex(/^(?!-)[^\p{Cc}<>]*$/u);
/** `POST` there. Empty, or null: as everywhere else. Answers like `GET`. */
export const IdentityWishSchema = z.strictObject({ name: plainly.optional(), email: plainly.regex(/^\S*$/).optional(), account: z.string().regex(/^[A-Za-z0-9][\w.-]*\/[A-Za-z0-9][\w-]*$/).nullable().optional() });

/** By these `gh` takes the token of an account from its environment: for GitHub itself, and for a server of a company. */
export const tokenNames = ['GH_TOKEN', 'GH_ENTERPRISE_TOKEN'] as const;
/** In the place of a token that `gh` does not have: with it nothing opens. */
export const noToken = 'signed-out';
export const tokensIn = (environment: Record<string, string | undefined>): string[] => tokenNames.flatMap((name) => (environment[name] && environment[name].length >= 8 && environment[name] !== noToken ? [environment[name]] : []));
export const withoutTokens = (text: string, environment: Parameters<typeof tokensIn>[0]): string => tokensIn(environment).reduce((rest, token) => rest.replaceAll(token, '••••••'), text);
