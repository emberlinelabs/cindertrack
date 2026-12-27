import { ChevronRight } from 'lucide-react';
import { useLists } from '../live/use-store.ts';
import { Mark } from '../parts/mark.tsx';
import { t } from '../words/words.ts';
import { othersWaiting } from './goal-steps.ts';
import { addressOf } from './place.ts';

/** On a phone the goals are a page away: what waits for the person says so next to where one writes. */
export function WaitsLine({ chatId }: { chatId: string }) {
  const goals = useLists().goals.filter(({ leadChatId }) => leadChatId === chatId);
  const asks = goals.filter(({ state }) => state === 'needs-you').length;
  const ready = goals.filter(({ state }) => state === 'ready').length;
  if (asks + ready === 0) return null;
  return (
    <a className="waits-line" href={addressOf({ view: 'goals', chatId })}>
      <Mark state={asks > 0 ? 'asks' : 'ready'} />
      {asks > 0 && <b>{t('goal.waitingInChat', { count: asks })}</b>}
      {ready > 0 && <span>{t('goal.toReview', { count: ready })}</span>}
      <ChevronRight className="small" />
    </a>
  );
}

/** On a phone the list is a page away too: which other chat has waited longest for the person, and how many more do. */
export function OthersWait({ chatId }: { chatId: string }) {
  const { chats, goals } = useLists();
  const [first, ...more] = othersWaiting(chats, goals, chatId);
  if (!first) return null;
  return (
    <a className="waits-line" data-others href={addressOf({ view: 'chat', chatId: first.id })}>
      <Mark state="asks" />
      <b><bdi>{first.title}</bdi></b>
      <span>{t('list.waits')}</span>
      {more.length > 0 && <span>+{more.length}</span>}
      <ChevronRight className="small" />
    </a>
  );
}
