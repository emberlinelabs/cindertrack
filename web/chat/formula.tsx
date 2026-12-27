import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { t } from '../words/words.ts';
import { canDraw, drawn, learnToDraw, type Formula as Its } from './maths.ts';
import './formula.css';

/** A formula, drawn by the browser itself. Until that can be done, and when it is broken, it stands as it was written. */
export function Formula({ formula, isOpen }: { formula: Its; /** Its end is still to come. */ isOpen: boolean }) {
  const { written, tex, isDisplay } = formula;
  const [isReady, setReady] = useState(canDraw);
  const [isLong, setLong] = useState(false);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!isReady) void learnToDraw().then(() => setReady(true), () => {});
  }, [isReady]);
  const made = useMemo(() => (isReady && !isOpen ? drawn({ written, tex, isDisplay }) : null), [isReady, isOpen, written, tex, isDisplay]);
  useLayoutEffect(() => {
    const around = box.current!.closest('p, li, td, th, h3, h4, blockquote');
    if (!made || !around) return;
    const looks = new ResizeObserver(() => box.current && setLong(box.current.firstElementChild!.getBoundingClientRect().width > around.clientWidth + 1));
    looks.observe(around);
    return () => looks.disconnect();
  }, [made]);
  if (made === null) return <span ref={box} className="formula" dir="ltr" data-written data-display={isDisplay || undefined}>{written}</span>;
  return (
    <span
      ref={box} className="formula" dir="ltr" data-tex={written} data-display={isDisplay || undefined} data-long={isLong || undefined}
      {...(isLong && { tabIndex: 0, role: 'region', 'aria-label': t('chat.formula') })} dangerouslySetInnerHTML={{ __html: made }}
    />
  );
}
