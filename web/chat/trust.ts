import { useEffect, useState } from 'react';

import { TrustSchema, type Trust } from '../../protocol/trust.ts';
import { answersChanged, putAnswer, useAnswer } from '../live/answers.ts';
import { ask } from '../live/ask.ts';
import { useLists } from '../live/use-store.ts';
import type { FilesOf } from '../live/looks.ts';
import { wayTo } from '../panels/ask-core.ts';
import { useAgents } from './asked.ts';

/** What the folder brings along that starts by itself, and what the person said to it. Looked at again when a turn is over: the agent may have changed it. */
export function useTrust(of: FilesOf): Trust | null {
  const { value, again } = useAnswer(TrustSchema, wayTo(of, 'trust'));
  const state = useLists().chats.find(({ id }) => id === of.chatId)?.state;
  const agents = useAgents(of.projectId)?.agents.filter(({ installed }) => installed).length;
  const [first] = useState({ state, agents });
  useEffect(() => {
    if (state !== first.state || agents !== first.agents) again();
  }, [again, state, agents, first]);
  useEffect(() => {
    // It may have been pulled, or answered on another device.
    const back = () => { if (document.visibilityState === 'visible') again(); };
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [again]);
  return value;
}

/** Says yes or no to just these, as they were shown. */
export async function answerTrust(of: FilesOf, ids: string[], yes: boolean): Promise<void> {
  const where = wayTo(of, 'trust');
  putAnswer(where, await ask(TrustSchema, where, { method: 'POST', body: { ids, yes } }));
  // The same folder is looked at from other chats, and its commands may run now.
  answersChanged(['projects']);
  document.dispatchEvent(new Event('visibilitychange'));
}
