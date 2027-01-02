import { Ellipsis, GitFork, Reply } from 'lucide-react';
import { memo } from 'react';
import { useWidth } from '../frame/width.ts';
import { ModelName } from '../goals/names.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { HoverCard } from '../parts/hover-card.tsx';
import { Menu } from '../parts/menu.tsx';
import { moment, t } from '../words/words.ts';
import { useBackHere } from './back-here.tsx';
import { useChatPlace } from './chat-place.tsx';
import { CopyButton } from './copy.tsx';
import type { Entry } from './entries.ts';
import { reply } from './reply.tsx';
import { Sources } from './sources.tsx';
import './tools.css';

/** Under an answer: copy it, reply to it, branch from here, go back to here. Quiet, always there, and reached by the keyboard like any button. */
export const Tools = memo(function Tools({ entry, later }: { entry: Extract<Entry, { kind: 'tools' }>; /** So many turns stand below. */ later: number }) {
  const { chatId, isPart } = useChatPlace();
  const chat = useChat(chatId);
  const { answer, next, isNextAsked, turn } = entry;
  const { model, endedAt, used, adapter, how, error, folds } = turn.row!.body;
  // The line that says how it ended says when (`Ended`), but not of a limit.
  const isWhenSaid = how !== 'done' && !folds && error?.code !== 'limit';
  // On a phone the menu of a message is always in sight, and the next one stands right under this.
  const isBelow = useWidth() === 'phone' && isNextAsked;
  const isBusy = chat?.state === 'working' || chat?.state === 'asking';
  const { branch, folderItems, backItems, asks } = useBackHere(chatId, next, later);
  const text = () => answer.map(({ body }) => body.text.trim()).join('\n\n');
  const by = <>{model && <ModelName adapter={adapter ?? chat?.adapter ?? ''} model={model} />} {endedAt !== null && !isWhenSaid && <time>{moment(endedAt)}</time>}</>;
  return (
    <div className="tools">
      <CopyButton label={t('chat.copyAnswer')} text={text} />
      {chat && !isPart && <Button icon={Reply} hint={t('chat.reply')} onPress={() => reply(chatId, answer[0]!.itemId, 'agent', text())} />}
      {chatId && !isPart && <Button icon={GitFork} hint={t('chat.branch')} off={isBusy} onPress={branch} />}
      {chatId && !isPart && next !== null && !isBelow && <Menu button={<Button icon={Ellipsis} hint={t('chat.moreTools')} off={isBusy} />} items={[...folderItems, ...backItems]} />}
      <Sources items={turn.items} />
      <span className="by">
        {isPart ? by : <HoverCard card={() => <p>{t('chat.used', { input: used.input, cached: used.cacheRead, written: used.cacheWritten, output: used.output })}</p>}>{by}</HoverCard>}
      </span>
      {asks}
    </div>
  );
});
