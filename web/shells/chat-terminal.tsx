import { Copy, Eraser, Search, Wrench } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ShellLine } from '../../protocol/shells.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { copy } from '../chat/copy.tsx';
import { Transcript } from '../chat/transcript.tsx';
import { act } from '../live/act.ts';
import { useChat, useChatRows } from '../live/use-store.ts';
import { askCore } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import type { MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { Stop } from '../parts/stop.ts';
import { t } from '../words/words.ts';
import { Asking, Window, type Question } from './page.tsx';
import { useShells } from './shells-here.ts';
import type { OpenTerminal } from './terminal.ts';
import './chat-terminal.css';

/** The talk with an agent that has only a program for a terminal: that stands in the place of what was said. */
export function ChatTerminal({ chatId }: { chatId: string }) {
  const chat = useChat(chatId);
  const { shell, why, again } = useShellOf(chatId, `${chat?.state} ${chat?.since}`);
  if (!chat) return null;
  if (shell === undefined) return why && <Notice level="trouble">{t('chat.couldNot', { why })} <Button kind="bare" label={t('state.tryAgain')} onPress={again} /></Notice>;
  // Before the first one, or after it was closed: what was written to it, and why it did not begin.
  return shell ? <Held key={shell.id} chat={chat} shell={shell} /> : <Transcript chatId={chatId} />;
}

/** The terminal of a chat, as it stands now. Undefined: not known yet, and `why` says what kept it. Another one may begin whenever the chat works anew. */
function useShellOf(chatId: string, asOf: string): { shell: ShellLine | null | undefined; why: string | null; again(): void } {
  const all = useShells(chatId);
  const [told, setTold] = useState<ShellLine | null>();
  const [why, setWhy] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  useEffect(() => {
    const over = new AbortController();
    askCore<{ shell: ShellLine | null }>(`/api/chats/${encodeURIComponent(chatId)}/terminal`, { signal: over.signal }).then(
      ({ shell }) => (setTold(shell), setWhy(null)),
      (error: Error) => void (over.signal.aborted || setWhy(error.message)),
    );
    return () => over.abort();
  }, [chatId, asOf, turn]);
  return { shell: told && (all ? (all.find(({ id }) => id === told.id) ?? null) : told), why, again: () => setTurn(turn + 1) };
}

function Held({ chat, shell }: { chat: ChatLine; shell: ShellLine }) {
  const { id: chatId, projectId } = chat;
  const [terminal, setTerminal] = useState<OpenTerminal | null>(null);
  const [finding, setFinding] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [hushed, hush] = useState<string | null>(null);
  const { rows } = useChatRows(chatId);
  // Such as that it was not given the message: nothing else on this page says so.
  const said = rows.findLast((row) => row.kind === 'said' || row.kind === 'turn');
  const more: MenuItem[] = [
    { label: t('shell.find'), icon: Search, onPress: () => setFinding(true) },
    { label: t('shell.copyRecent'), icon: Copy, onPress: () => void copy(terminal?.recentText().trimEnd() ?? '') },
    { label: t('shell.clear'), icon: Eraser, onPress: () => terminal?.clear() },
    { label: t('shell.mend'), icon: Wrench, onPress: () => terminal?.mend() },
  ];
  return (
    <div className="chat-terminal">
      {said?.kind === 'said' && said.itemId !== hushed && <Notice level={said.body.level === 'warning' ? 'trouble' : 'info'} onClose={() => hush(said.itemId)}>{said.body.text}</Notice>}
      <Window shell={shell} of={{ projectId, chatId }} terminal={terminal} onTerminal={setTerminal} finding={finding} onFinding={setFinding} more={more} onQuestion={setQuestion} />
      <Asking question={question} onOver={() => setQuestion(null)} />
    </div>
  );
}

/** In the place of the message box while the program runs: it hears nothing but its own keys. */
export function TerminalFoot({ chatId, agent }: { chatId: string; agent: string }) {
  const [trouble, setTrouble] = useState<string | null>(null);
  const stop = () => act({ type: 'stop', chatId }).then(() => setTrouble(null), (error: Error) => setTrouble(error.message));
  return (
    <div className="terminal-foot">
      {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{trouble}</Notice>}
      <span role="status">{t('shell.agentRuns', { agent })}</span>
      <Button icon={Stop} label={t('shell.agentStop', { agent })} onPress={stop} />
    </div>
  );
}
