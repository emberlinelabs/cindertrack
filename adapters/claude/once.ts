import { tmpdir } from 'node:os';

import type { OneQuestion } from '../contract.ts';
import { environmentFor, withoutKeys } from './environment.ts';
import { programOf } from './find.ts';
import { sdk } from './sdk.ts';

/** One answer without tools, settings, memory or a chat that stays: what is sent is the order and the text, and nothing else. */
export async function answerOnce(given: NodeJS.ProcessEnv, { model, order, text }: OneQuestion, stop: AbortSignal): Promise<string> {
  stop.throwIfAborted();
  const { query } = await sdk(given);
  const environment = environmentFor(given);
  const abortController = new AbortController();
  const onStop = () => abortController.abort(stop.reason);
  stop.addEventListener('abort', onStop);
  const asked = query({
    prompt: text,
    options: {
      abortController, cwd: tmpdir(), env: environment, pathToClaudeCodeExecutable: programOf(environment), systemPrompt: order, ...(model !== null && { model }), maxTurns: 1,
      // The program leaves out what a model does not know: the older ones have no effort, the newer ones always think.
      effort: 'low', thinking: { type: 'disabled' },
      tools: [], mcpServers: {}, strictMcpConfig: true, settingSources: [], persistSession: false,
      settingsDelivery: 'argv', settings: { disableAllHooks: true, autoContinueAtUsageLimit: false, env: withoutKeys(given) },
    },
  });
  try {
    for await (const message of asked) {
      if (message.type !== 'result') continue;
      if (message.subtype === 'success' && !message.is_error) return message.result;
      throw new Error(message.subtype === 'success' ? message.result : message.errors.join('\n') || message.subtype);
    }
    throw new Error('Claude ended without an answer');
  } finally {
    stop.removeEventListener('abort', onStop);
    asked.close();
  }
}
