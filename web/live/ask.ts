import type { z } from 'zod';
import { noLine, Refused, type Reason } from './connection.ts';
import { toCore } from './key.ts';

/** For whoever has an old page before them. */
export const loadAnew = 'This page does not understand the answer of CinderTrack. Load the page again.';

/** Why the core did not do it. What stands before the core, or an old one, may answer without a word of ours. */
export async function reasonIn(answer: Response): Promise<Reason> {
  const said = await answer.json().catch(() => null);
  return said?.error ?? { code: 'failed', text: `CinderTrack answered with ${answer.status}. Try again in a moment.` };
}

/** What was answered, as JSON. The line can break in the middle of it. */
export const readIn = (answer: Response, signal?: AbortSignal): Promise<any> =>
  answer.json().catch((error) => {
    throw signal?.aborted ? error : new Refused(noLine);
  });

/** Asks the core over HTTP; what was sent is JSON. Rejects with `Refused`, as `act` does. */
export async function ask<T extends z.ZodType>(shape: T, where: string, { method = 'GET', body, signal }: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; signal?: AbortSignal } = {}): Promise<z.infer<T>> {
  const sent = body === undefined ? {} : { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
  const answer = await toCore(where, { method, ...sent, ...(signal && { signal }) });
  if (!answer.ok) throw new Refused(await reasonIn(answer));
  const read = shape.safeParse(await readIn(answer, signal));
  if (read.success) return read.data;
  console.error(`${where} was answered with something else:`, read.error);
  throw new Refused({ code: 'failed', text: loadAnew });
}
