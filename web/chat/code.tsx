import { memo, useEffect, useRef, useState } from 'react';
import { visible } from '../../protocol/visible.ts';
import { Pieces } from '../parts/code.tsx';
import type { CodePiece } from '../parts/code-pieces.ts';
import { FileSign } from '../parts/file-sign.tsx';
import { highlight } from '../parts/highlight.ts';
import { t } from '../words/words.ts';
import { CopyButton } from './copy.tsx';

/** Texts that were read, by language, the last ones last: what comes into view again has its colours at once. */
const known = new Map<string, Coloured>();
const mostKnown = 120;
interface Coloured {
  texts: string[];
  lines: CodePiece[][];
}
const nothing: Coloured = { texts: [], lines: [] };

function keep(key: string, coloured: Coloured): void {
  known.set(key, coloured);
  if (known.size > mostKnown) known.delete(known.keys().next().value!);
}

/** The lines of a text in the colours of its language. Lines that changed since they were read come plain until they are read again, the others keep theirs. */
export function useColours(text: string, language: string): CodePiece[][] {
  const key = `${language}\n${text}`;
  const [last, setLast] = useState<Coloured>(nothing);
  const mine = known.get(key) ?? last;
  const newest = useRef({ key, text, language });
  const isAsked = useRef(false);
  /** What was kept of this text when it was shorter. */
  const shorter = useRef<string | null>(null);
  useEffect(() => {
    newest.current = { key, text, language };
    // One at a time: a text that grows would be asked for faster than it is read.
    if (!isAsked.current) readNewest();
    function readNewest(): void {
      const { key, text, language } = newest.current;
      if (!language || known.has(key)) return;
      isAsked.current = true;
      void highlight(text, language).then((lines) => {
        isAsked.current = false;
        if (lines) {
          // While a text grows, each answer is about a shorter one, and still right for its lines.
          const coloured = { texts: text.split('\n'), lines };
          if (shorter.current !== null && key.startsWith(shorter.current)) known.delete(shorter.current);
          keep((shorter.current = key), coloured);
          setLast(coloured);
        }
        if (newest.current.key !== key) readNewest();
      });
    }
  }, [key]);
  return text.split('\n').map((line, index) => (mine.texts[index] === line ? mine.lines[index]! : [{ text: line }]));
}

const Line = memo(function Line({ pieces, isLast }: { pieces: CodePiece[]; isLast: boolean }) {
  return <span><Pieces pieces={pieces} />{isLast ? '' : '\n'}</span>;
}, (before, after) => before.isLast === after.isLast && (before.pieces === after.pieces || (before.pieces.length === 1 && after.pieces.length === 1 && before.pieces[0]!.text === after.pieces[0]!.text && before.pieces[0]!.kind === after.pieces[0]!.kind)));

/**
 * Code in an answer, and a command: whole, in its colours also while it is being written, with one press to copy it. It looks as the part `Code` does. `name`: the file
 * it is of, where the agent said one; it stands over it then, and the lines have their numbers.
 */
export function CodeBlock({ text, language = '', isCommand, name }: { text: string; language?: string; isCommand?: boolean; name?: string | undefined }) {
  // Seen are all its signs, copied is the text itself.
  const lines = useColours(visible(text), language);
  return (
    <div className="code" data-one={(lines.length === 1 && !name) || undefined} data-numbered={name ? '' : undefined} dir="ltr">
      {name && <header><FileSign path={name} /><bdi>{visible(name)}</bdi></header>}
      {/* A region one can scroll has to be reachable by the keyboard. */}
      <pre tabIndex={0}><code>{lines.map((pieces, index) => <Line key={index} pieces={pieces} isLast={index === lines.length - 1} />)}</code></pre>
      <CopyButton text={text} label={t(isCommand ? 'chat.copyCommand' : 'chat.copyCode')} />
    </div>
  );
}
