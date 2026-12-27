import { ArrowDown } from 'lucide-react';
import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { printed } from '../chat/printed.ts';
import { Button } from '../parts/button.tsx';
import { t, withMore } from '../words/words.ts';
import './log.css';

const most = 2000;
const block = 100;

/**
 * What a program goes on saying. It follows the end as long as one is there. Who reads further up keeps exactly what they read: nothing moves and
 * nothing is taken from under them, the new lines wait below and are counted.
 */
export function Log({ text, label }: { text: string; label: string }) {
  const [held, setHeld] = useState<string | null>(null);
  const [isWhole, setWhole] = useState(false);
  const box = useRef<HTMLPreElement>(null);
  const shown = held ?? text;
  const lines = useMemo(() => shown.replace(/\n$/, '').split('\n'), [shown]);
  // Blocks begin at round numbers: one that is full never changes again, so a word marked in it stays marked.
  const from = isWhole ? 0 : Math.max(0, Math.floor((lines.length - most) / block) * block);
  const blocks = useMemo(() => Array.from({ length: Math.ceil((lines.length - from) / block) }, (_, index) => ({ at: from + index * block, text: lines.slice(from + index * block, from + (index + 1) * block).join('\n') })), [lines, from]);
  useLayoutEffect(() => {
    if (held === null) box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'instant' });
  }, [blocks, held]);

  if (!text) return <p className="surface-none">{label ? withMore(label, t('act.noOutput')) : t('act.noOutput')}</p>;
  // A log that is only a window on its file loses lines at its beginning: then how many are new is not known.
  const count = held !== null && text !== held ? (text.startsWith(held) ? text.slice(held.length).split('\n').filter(Boolean).length : -1) : 0;
  return (
    <div className="surface-log">
      {label && <p>{label}</p>}
      <div>
        <pre
          ref={box} tabIndex={0} role="region" aria-label={label || t('surface.log')} dir="ltr"
          onScroll={({ currentTarget: it }) => {
            const isAtEnd = it.scrollHeight - it.clientHeight - it.scrollTop <= 24;
            if (isAtEnd && held !== null) setHeld(null);
            else if (!isAtEnd && held === null) setHeld(text);
          }}
        >
          {from > 0 && <button type="button" onClick={() => { setHeld(shown); setWhole(true); }}>{t('surface.allLines', { count: lines.length })}</button>}
          {blocks.map((one) => <Block key={one.at} text={one.text} />)}
        </pre>
        {count !== 0 && <Button icon={ArrowDown} label={count > 0 ? t('surface.newLines', { count }) : t('surface.newer')} onPress={() => setHeld(null)} />}
      </div>
    </div>
  );
}

/** shortcut: a colour that a program leaves on ends with its hundred lines; carry it over when somebody misses it. */
const Block = memo(function Block({ text }: { text: string }) {
  return <span className="block">{printed(text).map(({ text: piece, colour, isBold, isFaint }, index) => <span key={index} data-colour={colour} data-bold={isBold} data-faint={isFaint}>{piece}</span>)}</span>;
});
