import type { Knocks } from '../../protocol/services.ts';
import type { Reached } from './reach.ts';

/** Who answered, and how, the core does not say; that it takes no answer any more is all that is known here. */
const isOver = 'This question is over. If nobody has said yes in the app, the device was not let in.';

/**
 * Whoever makes a code in a terminal may have no other device that is in, so devices that come from outside are asked about there too, one after the
 * other, until `code` is used up or over. `ask` rejects once its signal says so. `left`: by Ctrl+C.
 */
export async function askHere({ core, code, until, left, ask, say, now = Date.now, wait }: {
  core: Pick<Reached, 'call'>;
  code: string;
  until: number;
  left: AbortSignal;
  ask(question: string, signal: AbortSignal): Promise<string>;
  say(text: string): void;
  now?(): number;
  /** A moment, or until `left`. */
  wait(): Promise<void>;
}): Promise<void> {
  const look = async () => (await core.call<Knocks>('GET', '/api/knocks')).open;
  const stands = async (id: string) => (await look()).some((one) => one.id === id);
  /** Null: nobody has typed, because it is over, was answered elsewhere, or one left. */
  async function typedFor({ id, name, words }: Knocks['open'][number]): Promise<string | null> {
    const over = new AbortController();
    const isGone = async (): Promise<null> => {
      do await wait(); while (!over.signal.aborted && !left.aborted && (await stands(id).catch(() => true)));
      return null;
    };
    const typed = ask(`\n${name} wants in from outside. It shows "${words}". Let it in? [y/n] `, AbortSignal.any([left, over.signal])).catch(() => null);
    return Promise.race([typed, isGone()]).finally(() => over.abort());
  }

  while (!left.aborted) {
    const [knock] = await look();
    if (left.aborted) return;
    if (!knock) {
      if (now() >= until) return;
      await wait();
      continue;
    }
    /** Nobody else can come with the code that was shown here. */
    const isOurs = code.startsWith(knock.code);
    const typed = await typedFor(knock);
    if (typed === null) {
      const isThere = await stands(knock.id);
      say(`\n${isThere ? 'The question still stands in the app.' : isOver}`);
      if (isOurs || isThere) return;
      continue;
    }
    const [, yes, no] = /^(?:(y|yes)|(n|no)\b.*)$/i.exec(typed.trim()) ?? [];
    if (!yes && !no) continue;
    try {
      await core.call('POST', `/api/knocks/${knock.id}`, { isLetIn: Boolean(yes) });
      say(`${yes ? 'It is let in.' : 'It was not let in. If that was not you, somebody else has seen a code of yours.'}${isOurs ? '' : ' It came with another code. The one above is still good.'}`);
    } catch (error) {
      if (await stands(knock.id)) throw error;
      say(isOver);
    }
    if (isOurs) return;
  }
}
