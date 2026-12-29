import type { FromRunner, ToolAnswer } from '../protocol/commands.ts';
import { newId } from '../protocol/ids.ts';

const no = (text: string): ToolAnswer => ({ ok: false, text });
const away = no('CinderTrack is starting anew just now. Nothing was done. Go on with the work and try again in a minute.');
const unknown = no('CinderTrack started anew in the middle of this, so nobody knows whether it was done. Look first, and do it again only if it was not.');
const tooLong = no('This takes longer than one call may take here, and it goes on without you. What a helper or the person says comes as a message. For anything else do something in between and look then; do not begin it twice.');

type Make = (name: string, input: unknown, gone: AbortSignal) => Promise<ToolAnswer>;
/** For an agent that gives up on a call after a while and would not hear its answer any more (`Adapter.longestCall`): it is answered before that. */
export const inTime = (call: Make, mostMs: number | undefined): Make =>
  mostMs === undefined ? call : (name, input, gone) => call(name, input, AbortSignal.any([gone, AbortSignal.timeout(mostMs)]));

interface Call {
  name: string;
  input: unknown;
  /** A core was told of it, so it may have been done. */
  isTold: boolean;
  /** It waits for the next core, however long that takes. */
  isPatient: boolean;
  timer?: NodeJS.Timeout;
  settle(answer: ToolAnswer): void;
}

/**
 * Hands what the agent does with its tools on to the core. Without a core a call waits for the next one, under the same id: a core that knows
 * the id goes on with it, and one that does not only does what no core was told of before. So nothing is ever done twice.
 */
export function callsOver({ say, isCoreThere, holdMs = 50_000 }: {
  say(frame: FromRunner): void;
  isCoreThere(): boolean;
  /** How long a call waits without a core. Many clients give up on a tool after a minute, and would then not hear why. */
  holdMs?: number;
}) {
  const open = new Map<string, Call>();

  function tell(id: string, one: Call): void {
    clearTimeout(one.timer);
    if (isCoreThere()) {
      say({ type: 'call', id, name: one.name, input: one.input, again: one.isTold });
      one.isTold = true;
    } else if (!one.isPatient) one.timer = setTimeout(() => one.settle(one.isTold ? unknown : away), holdMs);
  }
  const tellAll = () => { for (const [id, one] of open) tell(id, one); };

  return {
    call: (name: string, input: unknown, gone: AbortSignal, isPatient = false): Promise<ToolAnswer> =>
      new Promise((resolve) => {
        const id = newId();
        const settle = (answer: ToolAnswer) => {
          clearTimeout(one.timer);
          gone.removeEventListener('abort', hangUp);
          open.delete(id);
          resolve(answer);
        };
        const one: Call = { name, input, isTold: false, isPatient, settle };
        open.set(id, one);
        const hangUp = () => {
          if (one.isTold) say({ type: 'hung-up', id });
          settle((gone.reason as Error | undefined)?.name !== 'TimeoutError' ? unknown : one.isTold ? tooLong : away);
        };
        gone.addEventListener('abort', hangUp);
        tell(id, one);
      }),
    /** A core has come, or the same one over a new line. */
    here: tellAll,
    /** From now on each call waits only so long. */
    away: tellAll,
    answered: (id: string, answer: ToolAnswer | null) => open.get(id)?.settle(answer ?? unknown),
  };
}
