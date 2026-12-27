import type { CodePiece } from './code-pieces.ts';

let worker: Worker | undefined;
let asked = 0;
const waits = new Map<number, (pieces: CodePiece[][] | null) => void>();

function start(): Worker {
  const started = new Worker(new URL('./code-worker.ts', import.meta.url), { type: 'module' });
  started.onmessage = ({ data }: MessageEvent<{ id: number; pieces: CodePiece[][] | null }>) => {
    waits.get(data.id)?.(data.pieces);
    waits.delete(data.id);
  };
  started.onerror = () => {
    for (const done of waits.values()) done(null);
    waits.clear();
    // One that broke answers nobody any more: the next text gets a new one.
    started.terminate();
    if (worker === started) worker = undefined;
  };
  return started;
}

/** Lines of pieces in their colours, or nothing when the language is not known. Comes later than the words, which can be read without it. */
export function highlight(text: string, language: string): Promise<CodePiece[][] | null> {
  // shortcut: from here on a slow phone needs over two seconds for a before and after, and a text should not change under who reads it by then; cut it into parts when somebody misses the colours.
  if (text.length > 120_000 || typeof Worker === 'undefined') return Promise.resolve(null);
  worker ??= start();
  const id = ++asked;
  worker.postMessage({ id, text, language });
  return new Promise((done) => waits.set(id, done));
}
