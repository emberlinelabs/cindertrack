import { z } from 'zod';

/** What a project's folder brings along that starts by itself, or gives an agent more leave. Nothing of it runs before the person has agreed to exactly it. */
export const BroughtSchema = z.object({
  /** Another one as soon as anything in it is another. */
  id: z.string(),
  /** `command`: a quick command. `surface`: a command behind a saved surface. `git`: named by the repository's own Git config, or a hook in it. */
  kind: z.enum(['hook', 'server', 'plugin', 'setting', 'command', 'surface', 'git']),
  /** Whose it is, by its label; null: no agent's. */
  agent: z.string().nullable(),
  name: z.string(),
  /** The words that run, or what is set. */
  runs: z.string(),
  /** From the folder. */
  file: z.string(),
  /** Of a `command`: it is no quick one, but runs in each new folder of a chat, or before one is taken away. */
  step: z.enum(['setup', 'cleanup']).optional(),
});
export type Brought = z.infer<typeof BroughtSchema>;

/**
 * `GET /api/projects/:id/trust`, with `?chat=` for the folder that chat works in. `none`: the folder brings nothing. `open`: there is something
 * nobody has answered for. `yes`, or `files`: the person wants its files alone.
 */
export const TrustSchema = z.object({ state: z.enum(['none', 'open', 'yes', 'files']), brought: z.array(BroughtSchema) });
export type Trust = z.infer<typeof TrustSchema>;
/** `POST` of the same: an answer for just these, as the person saw them. Answers like `GET`. */
export const TrustWishSchema = z.object({ ids: z.array(z.string()).min(1).max(10_000), yes: z.boolean() });
