import { does } from '../frame/keys.ts';
import { createContext, use, useCallback, useEffect, useEffectEvent, useMemo, useRef, useState, type RefObject } from 'react';
import { FoundInChatSchema, type FoundInChat } from '../../protocol/talk.ts';
import { useInFocus } from '../frame/in-focus.ts';
import { useKept } from '../frame/kept.ts';
import { ask } from '../live/ask.ts';
import { bring, paint, rangesIn, wipe } from './found-marks.ts';

const pause = 150;

/** Whether the search of a chat is open: its menu opens it too. */
export const useFinding = (chatId: string) => useKept(`finding:${chatId}`, false);

/** The hit one stands at is in this row: what hides a part of it is open. */
export const FoundHereContext = createContext(false);
export const useFoundHere = (): boolean => use(FoundHereContext);

type Hit = FoundInChat['hits'][number];
export interface Finding {
  words: string;
  setWords(words: string): void;
  /** Null while nobody knows. */
  count: number | null;
  /** From 1; 0 when there is none. */
  at: number;
  isFailed: boolean;
  /** The row the hit is in: the page goes there. */
  row: string | null;
  step(by: 1 | -1): void;
  /** The row cannot be shown: on to the next. */
  passOver(): void;
  close(): void;
}

/** Finds words in the whole of a chat, goes from one place to the next, and marks them where they are drawn. */
export function useFind(parts: { chatId: string; box: RefObject<HTMLElement | null>; hasThoughts: boolean; /** Of the row at the top of the view. */ seqNow(): number; /** Another value: the chat has news. */ news: unknown }): Finding | null {
  const { chatId, box, hasThoughts, seqNow, news } = parts;
  const [isOpen, setOpen] = useFinding(chatId);
  const [words, setWords] = useKept(`find:${chatId}`, '');
  const [found, setFound] = useState<{ of: string; hits: Hit[] } | null>(null);
  const [isFailed, setFailed] = useState(false);
  /** `nth` of the places that are drawn in this row; -1: its last one. */
  const [at, setAt] = useState<{ row: number; nth: number }>({ row: 0, nth: 0 });
  const way = useRef<1 | -1>(1);
  const asked = isOpen ? words.trim() : '';

  useEffect(() => {
    if (!asked) return setFound(null);
    const gone = new AbortController();
    const soon = setTimeout(async () => {
      try {
        const answer = await ask(FoundInChatSchema, `/api/chats/${chatId}/find?words=${encodeURIComponent(asked)}`, { signal: gone.signal });
        const hits = answer.hits.filter(({ kind }) => hasThoughts || kind !== 'thought');
        setFailed(false);
        setFound((before) => {
          if (before?.of === asked) return { of: asked, hits };
          // From what is being read on, as one goes down the page; past the end of it the last one.
          const first = hits.findIndex(({ firstSeq }) => firstSeq >= seqNow());
          setAt({ row: first < 0 ? Math.max(0, hits.length - 1) : first, nth: 0 });
          return { of: asked, hits };
        });
      } catch {
        if (!gone.signal.aborted) setFailed(true);
      }
    }, pause);
    return () => {
      clearTimeout(soon);
      gone.abort();
    };
  }, [chatId, asked, hasThoughts, news]);

  const hits = found?.hits ?? [];
  const hit = hits[Math.min(at.row, hits.length - 1)];
  const drawn = useRef(0);
  const step = useCallback((by: 1 | -1) => {
    way.current = by;
    setAt((now) => {
      const next = now.nth < 0 ? drawn.current - 1 + by : now.nth + by;
      if (next >= 0 && next < drawn.current) return { ...now, nth: next };
      return { row: (now.row + by + hits.length) % Math.max(1, hits.length), nth: by > 0 ? 0 : -1 };
    });
  }, [hits.length]);
  const passOver = useCallback(() => setAt((now) => ({ row: (now.row + way.current + hits.length) % Math.max(1, hits.length), nth: way.current > 0 ? 0 : -1 })), [hits.length]);

  // The marks follow whatever is drawn: rows come and go as the page is moved.
  const isBrought = useRef<unknown>(null);
  const mark = useEffectEvent(() => {
    const page = box.current;
    if (!page || !asked) return;
    const all: Range[] = [];
    let now: Range | null = null;
    drawn.current = 0;
    for (const row of page.querySelectorAll<HTMLElement>('[data-row]')) {
      const ranges = rangesIn(row, asked);
      all.push(...ranges);
      if (row.dataset.row !== hit?.itemId) continue;
      drawn.current = ranges.length;
      now = ranges.at(Math.min(at.nth, ranges.length - 1)) ?? null;
    }
    paint(all, now);
    if (now && isBrought.current !== at) {
      isBrought.current = at;
      bring(now, page);
    }
  });
  useEffect(() => {
    const page = box.current;
    if (!page || !asked) return;
    let frame = 0;
    const soon = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(mark);
    };
    soon();
    const changed = new MutationObserver(soon);
    changed.observe(page, { childList: true, characterData: true, subtree: true });
    return () => {
      cancelAnimationFrame(frame);
      changed.disconnect();
      wipe();
    };
  }, [asked, at, hit?.itemId]);

  const isMine = useInFocus();
  const press = useEffectEvent((event: KeyboardEvent) => {
    if (chatId === '' || !isMine()) return;
    if (!does(event, 'keys.does.findHere')) return;
    const active = document.activeElement;
    // The whole of the chat, with its message box: there the caret stands most of the time.
    const isOurs = active === document.body || Boolean((box.current?.closest('.talk, .panel') ?? box.current?.closest('.transcript'))?.contains(active));
    // Pressed once more in our field, the browser's own search opens.
    if (!isOurs || active?.closest('.find-bar') || document.querySelector('dialog:modal')) return;
    event.preventDefault();
    setOpen(true);
  });
  useEffect(() => {
    const hear = (event: KeyboardEvent) => press(event);
    document.addEventListener('keydown', hear);
    return () => document.removeEventListener('keydown', hear);
  }, []);

  const close = useCallback(() => {
    setOpen(false);
    box.current?.focus({ preventScroll: true });
  }, [setOpen, box]);
  const before = useMemo(() => {
    const sums = [0];
    for (const { count } of hits) sums.push(sums.at(-1)! + count);
    return sums;
  }, [found]);
  if (!isOpen) return null;
  const isKnown = found !== null && found.of === asked;
  const place = Math.min(at.row, hits.length - 1);
  return {
    words, setWords, isFailed, step, passOver, close,
    count: !asked ? 0 : isKnown ? before.at(-1)! : null,
    at: hit ? before[place]! + (at.nth < 0 ? hit.count : Math.min(at.nth + 1, hit.count)) : 0,
    row: hit?.itemId ?? null,
  };
}
