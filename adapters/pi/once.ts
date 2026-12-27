import { tmpdir } from 'node:os';

import type { OneQuestion } from '../contract.ts';
import { explain } from './events.ts';
import { usablePi } from './find.ts';
import { startPi, trouble } from './link.ts';
import type { JsonRecord } from './wire.ts';

/** One answer of a Pi that keeps no session, has no tools and loads nothing: no extensions, skills, prompts or files of a project. */
export async function answerOnce(environment: NodeJS.ProcessEnv, { model, order, text }: OneQuestion, stop: AbortSignal): Promise<string> {
  const path = await usablePi(environment);
  stop.throwIfAborted();
  const answer = Promise.withResolvers<string>();
  let last: Record<string, any> = {};
  const hear = (record: JsonRecord) => {
    const { type, message } = record as Record<string, any>;
    if (type === 'message_end' && message?.role === 'assistant') last = message;
    if (type !== 'agent_settled') return;
    if (last.stopReason === 'error') {
      const { code, text: why } = explain(String(last.errorMessage ?? ''));
      return answer.reject(trouble(code, why));
    }
    answer.resolve((last.content ?? []).flatMap((block: Record<string, any>) => (block.type === 'text' ? [block.text] : [])).join(''));
  };
  const nothing = ['--no-session', '--no-tools', '--no-mcp', '--no-approve', '--no-extensions', '--no-skills', '--no-prompt-templates', '--no-context-files'];
  const link = startPi({ path, folder: tmpdir(), environment, hear, args: [...nothing, '--system-prompt', order, '--thinking', 'off', ...(model !== null ? ['--model', model] : [])] });
  const onStop = () => answer.reject(stop.reason);
  stop.addEventListener('abort', onStop);
  void link.gone.then(() => answer.reject(trouble('ended', 'Pi ended')));
  link.ask({ type: 'prompt', message: text }).catch(answer.reject);
  try {
    return await answer.promise;
  } finally {
    stop.removeEventListener('abort', onStop);
    await link.kill();
  }
}
