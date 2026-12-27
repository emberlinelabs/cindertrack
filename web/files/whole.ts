import { useEffect, useState } from 'react';
import { reasonIn } from '../live/ask.ts';
import { Refused } from '../live/connection.ts';
import { toCore } from '../live/key.ts';
import { wayTo } from '../panels/ask-core.ts';
import type { FilesDesk, Tab } from './desk.ts';

/** Letters lie in the memory of the page twice for a while. */
const mostBytes = 100 * 1024 * 1024;

/** All of a text: what stands in the editor, or of a file so large that only a part of it was opened, what lies on the disk. `isCut`: only its first 100 MB. */
export function useWhole(desk: FilesDesk, { path, opened }: Tab): { text: string | null; isCut: boolean; error: string | null } {
  const isPart = opened?.kind === 'text' && opened.part !== null;
  const [read, setRead] = useState<{ of: unknown; text: string | null; error: string | null }>({ of: null, text: null, error: null });
  useEffect(() => {
    if (!isPart) return;
    const over = new AbortController();
    toCore(wayTo(desk.of, 'files/bytes', { path }), { headers: { range: `bytes=0-${mostBytes - 1}` }, signal: over.signal })
      .then(async (answer) => {
        if (!answer.ok) throw new Refused(await reasonIn(answer));
        const text = await answer.text();
        // The last line of a piece may be half a line.
        setRead({ of: opened, text: opened.size > mostBytes ? text.slice(0, text.lastIndexOf('\n') + 1) : text, error: null });
      })
      .catch((error: Error) => void (over.signal.aborted || setRead({ of: opened, text: null, error: error.message })));
    return () => over.abort();
  }, [desk, path, opened, isPart]);
  if (!isPart) return { text: desk.editorOf(path)?.text() ?? null, isCut: false, error: null };
  return { text: read.of === opened ? read.text : null, isCut: opened.size > mostBytes, error: read.of === opened ? read.error : null };
}
