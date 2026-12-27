import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Output as Printed } from '../../protocol/events.ts';
import { WholePieceSchema } from '../../protocol/talk.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useChatPlace } from './chat-place.tsx';
import { CodeBlock } from './code.tsx';
import { printed, type Print } from './printed.ts';
import { useFoundHere } from './use-find.ts';
import './output.css';

/** Of what went well its end is enough, of what failed one wants to see more. */
const few = { ok: 4, other: 14 };

const gap = '\n…\n';

/** What a command printed, in a terminal's own colours. It begins at its end: its last lines, and all of them when asked for. */
export function Output({ output, itemId, isLive, isWell = false }: { output: Printed | undefined; /** Of its row, to ask for what was cut out of it. */ itemId: string; isLive: boolean; isWell?: boolean }) {
  const most = isWell ? few.ok : few.other;
  const [isPressed, setWhole] = useState(false);
  const isWhole = useFoundHere() || isPressed;
  const box = useRef<HTMLDivElement>(null);
  const text = (output?.text ?? '').replace(/\s+$/, '');
  const count = useMemo(() => output?.whole?.lines ?? text.split('\n').length, [output?.whole, text]);
  const { before, after, left, isLoading, trouble, more } = useMissing(output, text, itemId);
  const seen = useMemo(() => (isWhole ? printed(before) : printed(lastLines(text, most))), [before, text, isWhole, most]);
  const end = useMemo(() => (isWhole && after !== null ? printed(after) : null), [after, isWhole]);
  const follows = useRef(true);
  useLayoutEffect(() => {
    const it = box.current;
    if (it && follows.current) it.scrollTop = it.scrollHeight;
  }, [text, isWhole]);
  if (!text) return isLive ? null : <p className="output none">{t('act.noOutput')}</p>;
  return (
    <div className="output">
      <div
        ref={box}
        className="lines"
        role="region"
        tabIndex={isWhole ? 0 : undefined}
        aria-label={t('act.output')}
        onScroll={({ currentTarget: it }) => (follows.current = it.scrollHeight - it.clientHeight - it.scrollTop <= 32)}
      >
        <pre dir="ltr">{seen.map((print, index) => <Printing key={index} {...print} />)}</pre>
        {end && (
          <>
            {output?.whole ? <Button kind="bare" label={t('act.middle', { count: left })} busy={isLoading && t('act.middleComes')} onPress={more} /> : <p className="none">{t('act.leftOut', { count: output!.cut! })}</p>}
            {trouble && <Notice level="trouble">{trouble}</Notice>}
            <pre dir="ltr">{end.map((print, index) => <Printing key={index} {...print} />)}</pre>
          </>
        )}
      </div>
      {count > most && !isWhole && <button type="button" className="rest" onClick={() => setWhole(true)}>{t('act.showAll', { count })}</button>}
    </div>
  );
}

/** The beginning and the end of an output that was cut stand in its row. What is missing between them comes in pieces, when it is asked for. */
function useMissing(output: Printed | undefined, text: string, itemId: string) {
  const { chatId } = useChatPlace();
  const at = output?.cut ? text.indexOf(gap) : -1;
  const [head, tail] = at < 0 ? [text, null] : [text.slice(0, at), text.slice(at + gap.length)];
  const [middle, setMiddle] = useState('');
  const [isLoading, setLoading] = useState(false);
  const [trouble, setTrouble] = useState<string | null>(null);
  const left = Math.max(0, (output?.cut ?? 0) - middle.length);
  async function more(): Promise<void> {
    setLoading(true);
    setTrouble(null);
    try {
      const from = new TextEncoder().encode(head + middle).length;
      const piece = await ask(WholePieceSchema, `/api/chats/${chatId}/whole/${encodeURIComponent(itemId)}?from=${from}`);
      setMiddle(middle + piece.text.slice(0, left));
    } catch (error) {
      setTrouble((error as Error).message);
    } finally {
      setLoading(false);
    }
  }
  const isWhole = tail !== null && left === 0;
  return { before: head + middle + (isWhole ? tail : ''), after: isWhole ? null : tail, left, isLoading, trouble, more };
}

function Printing({ text, colour, isBold, isFaint }: Print) {
  if (!colour && !isBold && !isFaint) return text;
  return <span data-colour={colour} data-bold={isBold} data-faint={isFaint}>{text}</span>;
}

function lastLines(text: string, count: number): string {
  let at = text.length;
  for (let line = 0; line < count && at > 0; line++) at = text.lastIndexOf('\n', at - 1);
  return at <= 0 ? text : text.slice(at + 1);
}

/** What was read: it begins at its beginning, in its colours, without the numbers an agent sees before the lines. */
export function Reading({ output, language }: { output: Printed | undefined; language: string }) {
  const text = useMemo(() => (output?.text ?? '').replaceAll(/^ *\d+(?:→|\t)/gm, '').replace(/\n+$/, ''), [output?.text]);
  if (!text) return <p className="output none">{t('act.noOutput')}</p>;
  return <CodeBlock text={text} language={language} />;
}
