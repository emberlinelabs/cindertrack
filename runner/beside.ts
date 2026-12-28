import type { Beside } from '../adapters/contract.ts';
import type { ToolAnswer } from '../protocol/commands.ts';

/** Nobody hangs up on these: they end with the runner. */
const never = new AbortController().signal;

/** The terminal beside the chat, which the core opens (`core/terminals/shared.ts`): it is asked for over the same line as our tools, by names no tool has. */
export function besideOver(call: (name: string, input: unknown, gone: AbortSignal, isPatient?: boolean) => Promise<ToolAnswer>): Beside {
  return {
    async show(run) {
      const { ok, text } = await call('terminal/show', run, never, true);
      if (!ok) throw Object.assign(new Error(text), { code: 'no-terminal' });
    },
    press: async (keys) => (await call('terminal/press', { keys }, never)).ok,
    hold: async (how) => void (await call('terminal/hold', { how }, never)),
    end: async () => void (await call('terminal/end', {}, never)),
  };
}
