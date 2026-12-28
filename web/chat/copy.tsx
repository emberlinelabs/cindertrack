import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../parts/button.tsx';
import { copy } from '../parts/copy-text.ts';
import { t } from '../words/words.ts';

export { copy };

/** Says for a moment, by its mark and to a screen reader, whether it worked. */
export function CopyButton({ text, label }: { text: string | (() => string); label: string }) {
  const [went, setWent] = useState<{ well: boolean } | null>(null);
  useEffect(() => {
    if (!went) return;
    const over = setTimeout(() => setWent(null), 1600);
    return () => clearTimeout(over);
  }, [went]);
  const said = went && t(went.well ? 'chat.copied' : 'chat.notCopied');
  return (
    <span className="copy">
      <Button icon={went?.well ? Check : Copy} hint={said ?? label} onPress={async () => setWent({ well: await copy(typeof text === 'string' ? text : text()) })} />
      <span role="status" className="sr-only">{said}</span>
    </span>
  );
}
