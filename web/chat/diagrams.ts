/** Names of ours a diagram is drawn with. */
export const diagramColours = ['ground', 'raised', 'lift', 'line-strong', 'edge', 'ink', 'soft', 'minus-row', 'minus'] as const;
export interface DiagramAsked {
  id: number;
  text: string;
  colours: Record<(typeof diagramColours)[number], string>;
  /** So wide it should be at most: what goes from side to side may go downwards instead. */
  width: number;
}
export type DiagramDrawn = { id: number; svg: string } | { id: number; why: string };

/** Nobody waits longer for a drawing, and one that never ends is stopped. */
const patience = 15_000;
const mostKept = 60;
const drawn = new Map<string, Promise<string>>();
let last: Promise<unknown> = Promise.resolve();
let worker: Worker | undefined;
let asked = 0;

/**
 * A Mermaid diagram as the address of a picture. It is drawn in a thread of its own that has no page, and shown as a picture: no script runs in
 * one, nothing is fetched and no link leads anywhere, whatever stands in it.
 */
export function drawDiagram(text: string, colours: DiagramAsked['colours'], room: number): Promise<string> {
  // A few points more or less make no other drawing.
  const width = Math.max(240, Math.floor(room / 40) * 40);
  const key = `${width} ${Object.values(colours).join()}\n${text}`;
  const known = drawn.get(key);
  if (known) return known;
  // One after the other, so that the one that never ends is known.
  const work = last.then(() => ask({ text, colours, width }));
  last = work.catch(() => {});
  drawn.set(key, work);
  if (drawn.size > mostKept) drawn.delete(drawn.keys().next().value!);
  return work;
}

function ask(what: Omit<DiagramAsked, 'id'>): Promise<string> {
  if (typeof Worker === 'undefined') return Promise.reject(new Error('This browser has no worker'));
  worker ??= new Worker(new URL('./diagram-worker.ts', import.meta.url), { type: 'module' });
  const its = worker;
  return new Promise((done, fail) => {
    const stop = (why: string) => {
      its.terminate();
      worker = undefined;
      fail(new Error(why));
    };
    const timer = setTimeout(() => stop('It takes too long to draw'), patience);
    its.onerror = (event) => {
      clearTimeout(timer);
      stop(event.message || 'The drawing could not begin');
    };
    its.onmessage = ({ data }: MessageEvent<DiagramDrawn>) => {
      clearTimeout(timer);
      if ('svg' in data) done(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(data.svg)}`);
      else fail(new Error(data.why));
    };
    its.postMessage({ id: ++asked, ...what } satisfies DiagramAsked);
  });
}
