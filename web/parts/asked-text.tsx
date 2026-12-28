import type { ReactNode } from 'react';
import { visible } from '../../protocol/visible.ts';
import './asked-text.css';

/** Where one sentence ends and the next may begin; what stands in the letters of code has no sentences. */
const ends = /`[^`\n]*`|[.!?…]["”»)\]]*\s+|[。！？]\s*|\n+/g;
/** A full stop after one of these ends no sentence: "1.", "z. B.", "e.g.", "Dr.". */
const short = /(?:^|[\s("„“«])(?:\d+|\p{L}|(?:\p{L}+\.)+\p{L}+|dr|mr|mrs|ms|prof|st|vs|no|nr|tp|ca|cf|approx|bzw|resp|incl|inkl|sog|usw|vgl|pág|núm|ул|г|им|стр)\.$/iu;

/** A question is often the last of much that leads to it. What leads to it, and the question with all that belongs to it; the first is empty where all of it asks, or in doubt. */
export function askedIn(whole: string): [why: string, asks: string] {
  const text = whole.trim();
  if (!/[?？؟]["”»)\]]*$/.test(text)) return ['', text];
  for (const { 0: end, index } of [...text.matchAll(ends)].toReversed()) {
    if (end.startsWith('`')) continue;
    const [why, asks] = [text.slice(0, index + end.length).trim(), text.slice(index + end.length)];
    // A line of a list belongs to what stands over it, and one question to the next.
    if (asks && why && !/^(?:\p{Ll}|[-*•–]\s|\d+[.)]\s)/u.test(asks) && !/[?？؟]["”»)\]]*$/.test(why) && !short.test(why)) return [why, asks];
  }
  return ['', text];
}

/** So many letters may be more than the five lines a low window leaves them, and are too many to stand out. */
const long = 160;

/** What an agent asks: the question stands out from what leads to it. */
export function AskedText({ text, isOnly, rolls = false }: { text: string; /** In the window with the pictures it is the title already. */ isOnly?: boolean; /** Where it is long it rolls in itself: then the keys have to reach it, in Safari too. */ rolls?: boolean }): ReactNode {
  const keysOf = (words: string) => (rolls && words.length > long ? 0 : undefined);
  const [why, asks] = askedIn(visible(text));
  return (
    <div className="asked-text" data-only={isOnly || undefined}>
      {why && <p className="why" tabIndex={keysOf(why)}><bdi>{why}</bdi></p>}
      <p className="asks" data-long={asks.length > long || undefined} tabIndex={keysOf(asks)}><bdi>{asks}</bdi></p>
    </div>
  );
}
