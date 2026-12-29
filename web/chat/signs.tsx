import { memo, useLayoutEffect, useRef, type ReactNode, type RefObject } from 'react';

import type { Named } from '../../protocol/preset-names.ts';
import './command-tag.css';
import { stretchesOf, type Stretch } from './signs.ts';

// On a phone lines may break elsewhere in a field, and what lies behind the words would stand beside them: only a command or a mention, at the very beginning, is sure of its place.
const mouse = '(hover: hover) and (pointer: fine)';

/**
 * Quiet marks for a command, a mention, code, lists and quotes under the words of a field. The field draws its words itself, so the caret, the selection and an input
 * method are those of the browser; this lies behind it and never has a say in where a letter stands. Only the tag of a command lies over its letters.
 */
export const Signs = memo(function Signs({ text, presets, field }: { text: string; presets: readonly Named[] | undefined; field: RefObject<HTMLTextAreaElement | null> }): ReactNode {
  const behind = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const [from, to] = [field.current, behind.current];
    if (!from || !to) return;
    const follow = () => {
      // Without the scroll bar, where it takes room, and with its own rim.
      to.style.width = `calc(${from.clientWidth}px + 2 * var(--space-6))`;
      to.scrollTop = from.scrollTop;
      // Whoever is in the command itself, to change or to select it, needs its own letters; and one that breaks over two lines has only its ground.
      const called = to.querySelector('[data-is="command"]');
      if (!called) return;
      const isIn = document.activeElement === from && from.selectionStart <= called.firstChild!.textContent!.length;
      to.dataset.command = isIn ? 'open' : called.getClientRects().length > 1 ? 'broken' : 'whole';
    };
    follow();
    const size = new ResizeObserver(follow);
    size.observe(from);
    from.addEventListener('scroll', follow, { passive: true });
    from.addEventListener('blur', follow);
    document.addEventListener('selectionchange', follow);
    return () => {
      size.disconnect();
      from.removeEventListener('scroll', follow);
      from.removeEventListener('blur', follow);
      document.removeEventListener('selectionchange', follow);
    };
  });
  if (!text) return null;
  const all = stretchesOf(text, presets);
  const hasMouse = matchMedia(mouse).matches;
  const isMarked = (one: Stretch) => one.is === 'command' || (one.is === 'mention' && one === all[0]) || (one.is !== 'words' && hasMouse);
  if (!all.some(isMarked)) return null;
  return (
    <div ref={behind} className="signs wrote" dir="auto" aria-hidden="true">
      {all.map((one, at) => (isMarked(one) ? <span key={at} data-is={one.is}>{one.text}{one.is === 'command' && <b className="command-tag">{one.text}</b>}</span> : one.text))}
      {/* A last line that is empty has its height in the field too. */}
      {'\u200b'}
    </div>
  );
});
