import { useState } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { useChat } from '../live/use-store.ts';
import { Mark } from '../parts/mark.tsx';
import { t } from '../words/words.ts';
import { FolderLeft } from './folder-left.tsx';
import { GoOnHelper } from './go-on.tsx';
import { useHelper } from './helpers.ts';
import { canGoOn, isUnderWay, stateOf } from './state.ts';
import './crew-line.css';

/** Over the message box: how this chat stands as a helper. Its own helpers stand in the tray at the end of the talk (`chat/background.tsx`). */
export function CrewLine({ chatId }: { chatId: string }) {
  const chat = useChat(chatId);
  return chat?.helper ? <AsHelper chat={chat} /> : null;
}

function AsHelper({ chat }: { chat: ChatLine }) {
  const left = useHelper(chat.parentChatId!, chat.id)?.left ?? null;
  const [isAsked, setAsked] = useState(false);
  if (chat.helper!.state === 'waiting') return <div className="crew-line"><Mark state="queued" /><p>{t('crew.inLine', { place: chat.helper!.place ?? 1 })}</p></div>;
  const isStopped = canGoOn(chat);
  if (isUnderWay(chat) || (!left && !isStopped)) return null;
  return (
    <div className="crew-line">
      {left ? <FolderLeft chat={chat} left={left} isAsked={isAsked} onAsk={setAsked} /> : <p>{stateOf(chat)}</p>}
      {isStopped && <GoOnHelper id={chat.id} />}
    </div>
  );
}
