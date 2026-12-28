import { useEffect, useRef, useState } from 'react';
import { FlowSchema, type Flow } from '../../protocol/stats.ts';
import { isAtWork } from '../crew/state.ts';
import { useClock } from '../list/clock.ts';
import { ask } from '../live/ask.ts';
import { useOnScreen } from '../live/on-screen.ts';
import { useLineState, useLists } from '../live/use-store.ts';

/** How often it is looked at while somebody works, in milliseconds. The clock stands still while nobody sees the page. */
const often = 3000;

/** What is new laid over what was there. */
export function laidOver(before: Flow | null, said: Flow): Flow {
  if (said.whole || !before) return said;
  if (said.acts.length === 0) return { ...said, acts: before.acts };
  const key = ({ chatId, id }: Flow['acts'][number]) => `${chatId} ${id}`;
  const all = new Map(before.acts.map((act) => [key(act), act]));
  for (const act of said.acts) all.set(key(act), act);
  return { ...said, acts: [...all.values()].sort((a, b) => a.from - b.from) };
}

/** The flow of a chat or a goal, as long as somebody looks. Of ten thousand acts only the new ones are asked for again. */
export function useFlow(chatId: string, goalId: string | null): { flow: Flow | null; error: Error | null; isAlive: boolean; again: () => void } {
  const where = goalId ? `/api/goals/${encodeURIComponent(goalId)}/flow` : `/api/chats/${encodeURIComponent(chatId)}/flow`;
  const [read, setRead] = useState<{ where: string; flow: Flow | null; error: Error | null }>({ where, flow: null, error: null });
  const [tries, setTries] = useState(0);
  const { flow, error } = read.where === where ? read : { flow: null, error: null };
  const last = useRef({ where, flow });
  last.current = { where, flow };

  const isAway = useLineState().is === 'away';
  const isOnScreen = useOnScreen();
  const known = new Set([chatId, ...(flow?.chats.map((chat) => chat.chatId) ?? [])]);
  const mine = useLists().chats.filter((chat) => known.has(chat.id) || (chat.parentChatId !== null && known.has(chat.parentChatId)));
  const isAlive = mine.some((chat) => isAtWork(chat) || chat.state === 'asking');
  // Somebody came, began, asked or was done: that is not waited for.
  const turned = mine.map(({ id, state, helper, cursor }) => `${id}${state}${helper?.state ?? ''}${isAlive ? '' : cursor.seq}`).join(' ');
  const step = useClock((now) => (isAlive ? Math.floor(now / often) : 0));
  useEffect(() => {
    if (isAway || !isOnScreen) return;
    const before = last.current.flow;
    const after = before?.next ? `?${new URLSearchParams({ after: before.next })}` : '';
    // On a slow line the next one is asked for before this one is there: whichever fits what is shown is taken, and none waits for the last.
    const isMeant = () => last.current.where === where && last.current.flow === before;
    ask(FlowSchema, where + after).then(
      (said) => isMeant() && setRead({ where, flow: laidOver(before, said), error: null }),
      (error: Error) => isMeant() && setRead({ where, flow: before, error }),
    );
  }, [where, step, turned, tries, isAway, isOnScreen]);
  return { flow, error, isAlive, again: () => setTries((count) => count + 1) };
}
