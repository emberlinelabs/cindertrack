import { useEffect } from 'react';
import { z } from 'zod';
import { tell } from '../list/way-back.ts';
import { useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useChat } from '../live/use-store.ts';
import { t } from '../words/words.ts';

const WhenDoneSchema = z.object({ whenDone: z.array(z.string()), alwaysDone: z.array(z.string()), anywhere: z.boolean() });
const where = '/api/push';
export type WhenDone = 'once' | 'always' | null;

const howOf = (value: unknown, chatId: string): WhenDone => {
  const known = value as z.infer<typeof WhenDoneSchema> | null;
  return known?.alwaysDone.includes(chatId) ? 'always' : known?.whenDone.includes(chatId) ? 'once' : null;
};
/** Whether this chat rings when it is done. */
export function useWhenDone(chatId: string): { how: WhenDone; again: () => void } {
  const { value, again } = useAnswer(WhenDoneSchema, where);
  const state = useChat(chatId)?.state;
  const how = howOf(value, chatId);
  // Once it has rung the wish is over, and the core rings some seconds after the turn.
  useEffect(() => {
    if (how !== 'once' || state !== 'resting') return;
    const looks = setInterval(again, 5000);
    return () => clearInterval(looks);
  }, [how, state, again]);
  return { how, again };
}

export async function ringWhenDone(chatId: string, how: WhenDone, again: () => void): Promise<void> {
  try {
    await ask(z.unknown(), '/api/push/when-done', { method: 'POST', body: { chatId, on: how !== null, always: how === 'always' } });
    if (how !== null && !(await ask(WhenDoneSchema, where)).anywhere) tell(() => t('list.ring.nobody'));
  } catch (error) {
    tell(() => t('list.ring.failed', { why: (error as Error).message }));
  }
  again();
}
