import { useState } from 'react';
import { ChatHomeSchema } from '../../protocol/goals.ts';
import { idBeside } from '../../protocol/machines.ts';
import { newId } from '../../protocol/ids.ts';
import { openGoal } from '../layouts/goal-place.tsx';
import { act } from '../live/act.ts';
import { useAsked } from '../live/use-asked.ts';
import { useChat, useLists } from '../live/use-store.ts';
import { useLineTo } from '../live/machines.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Split } from '../parts/split.tsx';
import { t } from '../words/words.ts';
import { useCommitter } from './committer.tsx';
import { nameOfAct } from './land-bar.tsx';
import './land-bar.css';

/** Brings the work of a chat home that has a folder of its own and no goal; from the press on it is a goal like others. `stamp`: changes with the files. */
export function HomeBar({ chatId, stamp, name }: { chatId: string; stamp: string; /** What the merge is called here; left out: by its name. */ name?: string }) {
  const chat = useChat(chatId);
  const isSpokenFor = useLists().goals.some((goal) => goal.leadChatId === chatId && goal.state !== 'done' && goal.state !== 'dropped');
  return chat && chat.branch !== null && !chat.parentChatId && !isSpokenFor ? <Ways chatId={chatId} isBusy={chat.state === 'working' || chat.state === 'asking'} stamp={`${chat.changedAt} ${stamp}`} name={name} /> : null;
}

function Ways({ chatId, isBusy, stamp, name }: { chatId: string; isBusy: boolean; stamp: string; name: string | undefined }) {
  const { value, again } = useAsked(ChatHomeSchema, `/api/chats/${encodeURIComponent(chatId)}/home`, stamp);
  const isAway = useLineTo(chatId).is !== 'on';
  const [trouble, setTrouble] = useState<string | null>(null);
  const committer = useCommitter(useChat(chatId), value?.ways[0]?.lands ?? null);
  if (!value || value.ways.length === 0) return null;
  const off = isAway || isBusy;
  const press = async ({ how, lands }: (typeof value.ways)[number]) => {
    const goalId = idBeside(chatId, newId());
    setTrouble(null);
    try {
      await act({ type: 'goal-home', goalId, chatId, how, seen: lands.seen, ...(committer && { commits: committer.by }) });
      if (name === undefined) openGoal(goalId);
    } catch (error) {
      setTrouble((error as Error).message);
      // It was pressed for what is not there any more.
      again();
    }
  };
  const first = <Button label={name ?? nameOfAct(value.ways[0]!.lands)} off={off} onPress={() => press(value.ways[0]!)} />;
  return (
    <footer className="land-bar">
      <p><bdi>{committer?.says ?? value.ways[0]!.lands.text}</bdi></p>
      {/* What a mouse reads by resting on the other buttons. */}
      {value.ways.slice(1).map(({ how, lands }) => <p key={how} className="land-bar-other"><bdi>{lands.text}</bdi></p>)}
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      <div className="land-bar-acts">
        {value.ways.slice(1).toReversed().map((way) => <Button key={way.how} kind="bare" label={nameOfAct(way.lands)} hint={way.lands.text} off={off} onPress={() => press(way)} />)}
        {committer?.items ? <Split button={first} choose={t('goal.committer')} items={committer.items} /> : first}
      </div>
    </footer>
  );
}
