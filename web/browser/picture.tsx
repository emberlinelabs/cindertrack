import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type Ref } from 'react';
import type { PagePlace } from '../../protocol/browser.ts';
import { t } from '../words/words.ts';
import { hearHands, type HandParts } from './hands.ts';
import { fitted, toScreen, zoomed, type Extent, type View } from './point.ts';
import type { Screen } from './screen.ts';
import './picture.css';

/** A place of the page, over the picture of it. */
export function Mark({ view, place, name, kind }: { view: View; place: PagePlace; name?: string; kind: 'points' | 'agent' }) {
  const mark = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const { x, y, width, height } = toScreen(view, place);
    Object.assign(mark.current!.style, { translate: `${x}px ${y}px`, width: `${width}px`, height: `${height}px` });
  });
  const isLow = toScreen(view, place).y < 28;
  return <div className="on-picture" data-kind={kind} ref={mark} aria-hidden>{name && <span data-low={isLow || undefined}><bdi>{name}</bdi></span>}</div>;
}

interface PictureProps {
  screen: Screen;
  /** What is shown: another one begins as a whole picture. */
  shown: string;
  /** For a screen reader, which hears of the picture nothing else. */
  name: string;
  /** What the hands do; left out: it can only be looked at, and brought nearer. */
  hands?: Pick<HandParts, 'mayTouch' | 'say' | 'pointing' | 'toAddress'>;
  field?: Ref<HTMLTextAreaElement>;
  onBox?: (box: Extent, zoom: number) => void;
  /** The picture is old: there is no line. */
  isOld: boolean;
  /** What lies over the picture, drawn anew when it moves. */
  children?: (view: View) => ReactNode;
}

/** The picture of a page or of a phone, as large as it fits, and the hands over it. No picture passes through React. */
export function Picture({ screen, shown, name, hands, field: fieldOf, onBox, isOld, children }: PictureProps) {
  const box = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const [view, setView] = useState<View | null>(null);
  const now = useRef({ view, hands, onBox });
  now.current = { ...now.current, hands, onBox };
  const put = (next: View | null) => {
    now.current.view = next;
    setView(next);
  };

  useEffect(() => {
    const pen = canvas.current!.getContext('2d', { alpha: false })!;
    pen.canvas.width = pen.canvas.height = 0;
    put(null);
    screen.show((picture, { width, height }) => {
      const sheet = canvas.current;
      if (!sheet) return;
      if (sheet.width !== picture.width || sheet.height !== picture.height) Object.assign(sheet, { width: picture.width, height: picture.height });
      pen.drawImage(picture, 0, 0);
      const { view: before } = now.current;
      if (before?.page.width !== width || before.page.height !== height) put(fitted(sizeOf(box.current!), { width, height }));
    });
    return () => screen.show(null);
  }, [screen, shown]);

  useLayoutEffect(() => {
    const place = box.current!;
    const watch = new ResizeObserver(() => {
      // Not on the screen now. It comes back as it was.
      if (place.clientWidth === 0) return;
      const { view: before } = now.current;
      // What was near stays near; only the box is another one.
      if (before) put(zoomed({ ...before, box: sizeOf(place) }, 1, { x: 0, y: 0 }));
      now.current.onBox?.(sizeOf(place), now.current.view?.zoom ?? 1);
    });
    watch.observe(place);
    return () => watch.disconnect();
  }, []);
  const zoom = view?.zoom;
  useEffect(() => {
    if (zoom !== undefined) now.current.onBox?.(sizeOf(box.current!), zoom);
  }, [zoom]);

  useLayoutEffect(() => {
    if (!view) return;
    const { x, y, width, height } = toScreen(view, { x: 0, y: 0, ...view.page });
    Object.assign(canvas.current!.style, { translate: `${x}px ${y}px`, width: `${width}px`, height: `${height}px` });
  }, [view]);

  useEffect(
    () =>
      hearHands({
        box: box.current!, field: field.current!,
        view: () => now.current.view,
        setView: put,
        mayTouch: () => now.current.hands?.mayTouch() ?? false,
        say: (hand) => now.current.hands?.say(hand),
        pointing: () => now.current.hands?.pointing() ?? null,
        toAddress: () => now.current.hands?.toAddress(),
      }),
    [],
  );
  const hasField = hands !== undefined;
  return (
    // Places in it are counted from the left, whatever way the words around it run.
    <div className="picture" dir="ltr" data-old={isOld || undefined} data-waits={!view || undefined}>
      <div className="hands" ref={box} data-touches={hasField || undefined}>
        <canvas ref={canvas} role="img" aria-label={name} />
        <textarea
          ref={(it) => {
            field.current = it;
            if (typeof fieldOf === 'function') fieldOf(it);
            else if (fieldOf) fieldOf.current = it;
          }}
          aria-label={name} aria-description={hasField ? t('browser.keysGoIn') : undefined} disabled={!hasField} autoCapitalize="off" autoComplete="off" autoCorrect="off" spellCheck={false}
        />
      </div>
      {view && children?.(view)}
    </div>
  );
}

const sizeOf = (element: HTMLElement): Extent => ({ width: Math.max(1, element.clientWidth), height: Math.max(1, element.clientHeight) });
