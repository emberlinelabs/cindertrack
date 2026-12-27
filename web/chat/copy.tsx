import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';

export async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return copyOld(text);
  }
}

/** A phone that reaches the computer by plain HTTP has no clipboard of the new kind. */
function copyOld(text: string): boolean {
  const before = document.activeElement as HTMLElement | null;
  const field = Object.assign(document.createElement('textarea'), { value: text, readOnly: true, className: 'sr-only' });
  (before?.closest('dialog') ?? document.body).append(field);
  field.select();
  try {
    return document.execCommand('copy');
  } catch {
    return false;
  } finally {
    field.remove();
    before?.focus({ preventScroll: true });
  }
}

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
