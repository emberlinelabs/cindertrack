import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { visible } from '../../protocol/visible.ts';
import { t } from '../words/words.ts';
import { Button } from './button.tsx';
import { copy } from './copy-text.ts';
import type { CodePiece } from './code-pieces.ts';
import { highlight } from './highlight.ts';
import './code.css';

/** Pieces of code in their colours; also for a line of a difference. */
export const Pieces = ({ pieces }: { pieces: CodePiece[] }) => pieces.map(({ text, kind }, index) => (kind ? <span key={index} data-code={kind}>{text}</span> : text));

/** Code or a command, to be read and copied: seen are all its signs, copied is `text` itself. `wraps`: a yes to it is asked for, so its end is not left to be scrolled to. */
export function Code({ text, language, wraps }: { text: string; language?: string; wraps?: boolean }) {
  const shown = visible(text);
  const [coloured, setColoured] = useState<{ of: string; lines: CodePiece[][] | null }>();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!language) return;
    let gone = false;
    void highlight(shown, language).then((lines) => { if (!gone) setColoured({ of: shown, lines }); });
    return () => { gone = true; };
  }, [shown, language]);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);
  const lines = coloured?.of === shown ? coloured.lines : null;
  return (
    <div className="code" data-one={shown.includes('\n') ? undefined : ''} data-wraps={wraps || undefined} dir="ltr">
      <pre tabIndex={0}><code>{lines ? lines.map((pieces, index) => <span key={index}><Pieces pieces={pieces} />{index < lines.length - 1 && '\n'}</span>) : shown}</code></pre>
      <Button icon={copied ? Check : Copy} hint={copied ? t('frame.copied') : t('frame.copy')} onPress={async () => setCopied(await copy(text))} />
    </div>
  );
}
