import { useEffect } from 'react';
import { BehindSchema } from '../../protocol/talk.ts';
import { useAsked } from '../live/use-asked.ts';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useChatPlace } from './chat-place.tsx';
import { CodeBlock } from './code.tsx';
import { Output } from './output.tsx';
import './printed-here.css';

/** So long after an answer it is asked again: what is asked costs the computer a look at its processes. Whoever only shows how far it is needs it less often. */
const [every, everyBrief] = [2_000, 5_000];

/** What such a command prints, asked again and again. `isBrief`: only how much of its tests is over. Null: nothing is to be asked. */
export function usePrinted(chatId: string, id: string | null, isBrief = false) {
  const asked = useAsked(BehindSchema, id && `/api/chats/${chatId}/background/${encodeURIComponent(id)}${isBrief ? '?brief=1' : ''}`);
  const { value, error, again } = asked;
  useEffect(() => {
    if (!value && !error) return;
    // A page that nobody sees asks when it is looked at again.
    const look = () => { if (document.visibilityState === 'visible') again(); };
    const timer = setTimeout(look, isBrief ? everyBrief : every);
    document.addEventListener('visibilitychange', look);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', look);
    };
  }, [value, error, again, isBrief]);
  return asked;
}

/** A command that runs behind the turn: its whole line, and what it prints, as long as somebody has it open. */
export function PrintedHere({ chatId, id }: { chatId: string; id: string }) {
  const { agent } = useChatPlace();
  const { value, error } = usePrinted(chatId, id);
  if (!value) return error && <Notice level="trouble">{error.message}</Notice>;
  const { command, text, cut, file, untold } = value;
  return (
    <div className="printed-here">
      <CodeBlock text={command} language="bash" isCommand />
      {file && <p className="note"><bdi>{t('act.from', { file })}</bdi></p>}
      {text.trim() ? <Output output={{ text: cut ? `…\n${text}` : text }} itemId={id} isLive /> : <p className="note">{t('act.nothingYet')}</p>}
      {untold && <p className="note">{t('act.untold', { agent })}</p>}
    </div>
  );
}
