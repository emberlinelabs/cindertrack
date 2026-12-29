import type { ReactNode } from 'react';
import { Asks } from '../chat/ask-card.tsx';
import { Box } from '../chat/composer.tsx';
import { Transcript } from '../chat/transcript.tsx';
import { Panel } from '../frame/shell.tsx';
import { useNames } from '../goals/names.ts';
import { Beside } from '../live/on-screen.ts';
import { useChat, useIsAbsent } from '../live/use-store.ts';
import { Nothing } from '../panels/head.tsx';
import { t } from '../words/words.ts';
import { CrewLine } from './crew-line.tsx';
import { runsOn } from './helper-chat.tsx';
import { SubAgent } from './sub-agent.tsx';
import { actIn } from './where.ts';
import { Which } from './which.tsx';

/** The page of the panel for the subagents of a chat, one at a time. `path`: which (`where.ts`), `itemId`: a row of it; `isAlone`: the talk beside it is covered. */
export function AgentPage({ chatId, path, itemId, isAlone }: { chatId: string; path: string | undefined; itemId: string | undefined; isAlone: boolean }) {
  const parent = useChat(chatId);
  const act = actIn(path);
  if (!path) return <Panel tab="agent"><Nothing name={t('crew.own.gone')} /></Panel>;
  return (
    <Beside value>
      {act === null ? <WithChat key={path} parentId={chatId} chatId={path} row={itemId} />
        : parent ? <SubAgent key={path} chatId={chatId} helperId={act} itemId={itemId} inPanel={isAlone ? 'alone' : 'beside'} />
        : <NotHere chatId={chatId} name={t('crew.own.gone')} />}
    </Beside>
  );
}

/** One that has a chat: its talk, what it asks, and its box. */
function WithChat({ parentId, chatId, row }: { parentId: string; chatId: string; row: string | undefined }) {
  const chat = useChat(chatId);
  const nameOf = useNames();
  if (!chat) return <NotHere chatId={chatId} name={t('crew.gone')} head={<Which chatId={parentId} path={chatId} name={t('frame.agent')} />} />;
  return (
    <Panel tab="agent" name={chat.title} foot={<><CrewLine chatId={chatId} /><Asks chatId={chatId} /><Box chatId={chatId} /></>}>
      <Which chatId={parentId} path={chatId} name={chat.title} about={runsOn(chat, nameOf) || nameOf({ adapter: chat.adapter, model: null })} />
      <Transcript chatId={chatId} row={row} />
    </Panel>
  );
}

/** The core has not told of that chat yet, or there is none. `name`: what is said then, under `head`. */
function NotHere({ chatId, name, head }: { chatId: string; name: string; head?: ReactNode }) {
  const isAbsent = useIsAbsent(chatId);
  return <Panel tab="agent">{isAbsent ? <>{head}<Nothing name={name} /></> : <p className="hollow" role="status">{t('frame.starting')}</p>}</Panel>;
}
