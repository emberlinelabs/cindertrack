import { noLine, Refused } from '../live/connection.ts';
import type { FilesOf } from '../live/looks.ts';
import { chatThere } from '../live/not-yet.ts';
import { readIn, reasonIn } from '../live/ask.ts';
import { toCore } from '../live/key.ts';

/** A refusal of the core, with what else it says: the version a file has now, the largest upload. */
export class Declined extends Refused {
  more: Record<string, any>;
  constructor(reason: { code: string; text: string }) {
    super(reason);
    this.more = reason;
  }
}

/** Asks and gives back the answer; rejects with `Declined`, or with `Refused` when nobody answers. */
export async function askCore<T>(way: string, { method = 'GET', body, signal }: { method?: 'GET' | 'POST' | 'DELETE'; body?: unknown; signal?: AbortSignal } = {}): Promise<T> {
  const answer = await toCore(way, { method, signal, ...(body !== undefined && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }) });
  if (!answer.ok) throw new Declined(await reasonIn(answer));
  return readIn(answer, signal);
}

/** The address of something of a project, or of the folder a chat of it works in: `files/open`, `ports`. */
export function wayTo({ projectId, chatId }: FilesOf, what: string, query: Record<string, string | number | undefined> = {}): string {
  const asked = new URLSearchParams(Object.entries(query).flatMap(([name, value]) => (value === undefined ? [] : [[name, String(value)]])));
  const chat = chatThere(chatId);
  if (chat !== undefined) asked.set('chat', chat);
  return `/api/projects/${encodeURIComponent(projectId)}/${what}${asked.size > 0 ? `?${asked}` : ''}`;
}

/** An answer line by line, as it comes. */
export async function* linesOf<T>(way: string, signal: AbortSignal): AsyncGenerator<T> {
  const answer = await toCore(way, { signal });
  if (!answer.ok) throw new Declined(await reasonIn(answer));
  const reader = answer.body!.pipeThrough(new TextDecoderStream()).getReader();
  const next = () => reader.read().catch((error) => {
    throw signal.aborted ? error : new Refused(noLine);
  });
  let rest = '';
  for (let piece = await next(); !piece.done; piece = await next()) {
    const lines = (rest + piece.value).split('\n');
    rest = lines.pop()!;
    for (const line of lines) yield JSON.parse(line);
  }
  if (rest) yield JSON.parse(rest);
}
