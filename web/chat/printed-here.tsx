import { useEffect } from 'react';
import { BehindSchema } from '../../protocol/talk.ts';
import { useAsked } from '../live/use-asked.ts';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useChatPlace } from './chat-place.tsx';
import { CodeBlock } from './code.tsx';
import { Output } from './output.tsx';
import './printed-here.css';

/** So long after an answer it is asked again: what is asked costs the computer a look at its processes. */
const every = 2_000;

/** A command that runs behind the turn: its whole line, and what it prints, as long as somebody has it open. */
export function PrintedHere({ chatId, id }: { chatId: string; id: string }) {
  const { agent } = useChatPlace();
  const { value, error, again } = useAsked(BehindSchema, `/api/chats/${chatId}/background/${encodeURIComponent(id)}`);
  useEffect(() => {
    if (!value && !error) return;
    const timer = setTimeout(again, every);
    return () => clearTimeout(timer);
  }, [value, error, again]);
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
