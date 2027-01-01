import { Bot } from 'lucide-react';
import { memo, useState } from 'react';
import type { ChatLine } from '../../protocol/wire.ts';
import { useChatPlace } from '../chat/chat-place.tsx';
import { Clock } from '../chat/clock.tsx';
import { At, firstLine, HelperLook } from '../chat/helper-row.tsx';
import { Prose } from '../chat/markdown.tsx';
import { effortWord } from '../chat/models.ts';
import { MarkLine } from '../chat/turn-fold.tsx';
import type { Wanted } from '../chat/turns.ts';
import { addressOf } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import { stop } from '../list/own.ts';
import { helperSaying } from '../list/saying.ts';
import { useChat, useIsAbsent } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { facts, said, t, took } from '../words/words.ts';
import { FolderLeft } from './folder-left.tsx';
import { GoOnHelper } from './go-on.tsx';
import { useHelper, type HelperPage } from './helpers.ts';
import { asksParent, asksPerson, atItSince, canGoOn, isAtWork, isUnderWay, markOf, stateOf } from './state.ts';
import { placeOfChat } from './where.ts';
import './helper-chat.css';

/** What it does for the agent that called it, and what it runs on. */
export const runsOn = ({ adapter, options, helper }: ChatLine, nameOf: ReturnType<typeof useNames>): string =>
  facts(helper?.role && t(`crew.role.${helper.role}`), options.model && nameOf({ adapter, model: options.model }), options.effort && effortWord(options.effort));

/** A helper with a chat of its own, where it was begun: what came of it, and the way to it. As long as it works, that stands in the tray at the end of the talk (`Background`). It draws itself again, and nothing around it. */
export const HelperChat = memo(function HelperChat({ helperId, wanted, inGroup, isOpen, onOpen }: { helperId: string; wanted?: Wanted | undefined; inGroup?: boolean | undefined; isOpen: boolean; onOpen(): void }) {
  const chat = useChat(helperId);
  const { chatId, adapter, isPart } = useChatPlace();
  const page = useHelper(chatId, helperId);
  const nameOf = useNames();
  const isGone = useIsAbsent(helperId);
  const isAsked = useChat(chatId)?.state === 'asking';
  if (!chat && wanted) return <HelperLook look="line" inGroup={inGroup} mark={isAsked ? 'asks' : 'unchecked'} logo={wanted.provider ?? adapter} title={wanted.name} gist={wanted.model} isOpen={isOpen} onOpen={onOpen} now={isAsked ? <span className="waits">{t('act.isWaiting')}</span> : <span>{t('act.isRefused')}</span>} wish={wanted.task} />;
  // An older one is on its way.
  if (!chat) return isGone && <MarkLine icon={Bot}>{t('crew.gone')}</MarkLine>;
  const { title, helper } = chat;
  const isInTray = isUnderWay(chat) && chat.parentChatId === chatId && !isPart;
  const last = isUnderWay(chat) ? null : page?.last;
  const isFailed = !isAtWork(chat) && (helper?.how === 'failed' || helper?.how === 'lost');
  return (
    <HelperLook
      look="line" inGroup={inGroup} href={addressOf(placeOfChat(chat))}
      mark={markOf(chat)} logo={chat.adapter} title={title} gist={runsOn(chat, nameOf)} isWrong={isFailed} isOpen={isOpen} onOpen={onOpen}
      now={!isInTray && <HelperNow chat={chat} result={firstLine(last?.words) || (last?.trouble && said(last.trouble)) || undefined} />} end={!isInTray && <HelperSince chat={chat} last={last} />}
      acts={isUnderWay(chat) ? !isInTray && <StopHelper id={helperId} /> : canGoOn(chat) && <GoOnHelper id={helperId} />}
      wish={page?.task}
    >
      <Report chat={chat} page={page} />
    </HelperLook>
  );
});

export const StopHelper = ({ id }: { id: string }) => <Button kind="bare" label={t('chat.stop')} hint={t('crew.stop')} onPress={() => stop(id).then(() => {})} />;

/** `result`: what it said at its end. */
export function HelperNow({ chat, result }: { chat: ChatLine; result?: string | undefined }) {
  const { helper } = chat;
  if (asksPerson(chat)) return <span className="waits">{t('crew.asksYou')}</span>;
  if (isAtWork(chat) && helper?.state !== 'waiting') {
    const says = asksParent(chat) ? null : helperSaying(chat, undefined);
    return says ? <At {...says} /> : <span>{stateOf(chat)}</span>;
  }
  const isWrong = helper?.how === 'failed' || helper?.how === 'lost';
  return <>{(isWrong || !result) && <span className={isWrong ? 'why' : undefined}>{stateOf(chat)}</span>}{result && <At before={result} />}</>;
}

export function HelperSince({ chat, last }: { chat: ChatLine; last?: HelperPage['last'] | undefined }) {
  if (chat.helper?.state === 'waiting') return null;
  // Written to once more after its end: its clock of then says nothing about what comes.
  if (chat.isBeginning && !isUnderWay(chat)) return null;
  if (isAtWork(chat)) return <Clock since={atItSince(chat)} />;
  return last && last.took >= 1000 && <time>{took(last.took)}</time>;
}

/** What it said at its end, whole, and what still lies in its folder. */
function Report({ chat, page }: { chat: ChatLine; page: HelperPage | null }) {
  const [isAsked, setAsked] = useState(false);
  if (isUnderWay(chat) || !page?.last) return null;
  const { words, trouble } = page.last;
  return (
    <section className="report" aria-label={t('crew.report')}>
      {trouble && <p className="trouble"><bdi>{said(trouble)}</bdi></p>}
      {words ? <div className="wrote"><Prose text={words} /></div> : !trouble && <p>{t('crew.noReport')}</p>}
      <FolderLeft chat={chat} left={page.left} isAsked={isAsked} onAsk={setAsked} />
    </section>
  );
}
