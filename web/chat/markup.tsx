import { ArrowUpRight, Crop, Pencil, Square, Type, Undo2, X, type LucideIcon } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';

import { mostPicture, type Attachment } from '../../protocol/events.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { isMark, keepMarks, marksOf, paint, paintCrop, viewOf, type Box, type Ink, type Point, type Step, type Tool } from './marks.ts';
import { addressOfFile } from './uploads.ts';
import './markup.css';

const tools: [Tool, LucideIcon][] = [['arrow', ArrowUpRight], ['box', Square], ['pen', Pencil], ['text', Type], ['crop', Crop]];
const mostOnScreen = 2048;

const inkOf = (sheet: Element): Ink => {
  const { color, backgroundColor, fontFamily } = getComputedStyle(sheet);
  return { colour: color, around: backgroundColor, face: fontFamily };
};
const blobOf = (canvas: HTMLCanvasElement, type: string) => new Promise<Blob | null>((done) => canvas.toBlob(done, type, 0.92));

/**
 * Marks a picture before it is sent: an arrow, a box, a line, words, a crop. The marked one takes the place of the picture; opened again, its
 * marks can still be taken back. `onKeep` fails when the picture did not get to the core: then the marks stay.
 */
export function Markup({ file, chatId, onKeep, onClose }: { file: Attachment; chatId: string; onKeep(marked: File, from: string, steps: Step[]): Promise<void>; onClose(): void }) {
  const heading = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const sheet = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [before] = useState(() => marksOf(file.path));
  const [steps, setSteps] = useState(before.steps);
  /** The mark being drawn. A pointer moves faster than the page is drawn, so the next move reads it here. */
  const drawn = useRef<Step | null>(null);
  const [live, setLive] = useState<Step | null>(null);
  const [tool, setTool] = useState<Tool>('arrow');
  const [writing, setWriting] = useState<Step | null>(null);
  const [picture, setPicture] = useState<HTMLImageElement | null>(null);
  const [wrong, setWrong] = useState<'pictureFailed' | 'notKept' | null>(null);

  useEffect(() => dialog.current!.showModal(), []);
  useEffect(() => {
    const loading = new Image();
    loading.onload = () => setPicture(loading);
    loading.onerror = () => setWrong('pictureFailed');
    loading.src = addressOfFile(before.from, chatId);
  }, [before, chatId]);
  // Closed by mistake, nothing is lost.
  useEffect(() => keepMarks(file.path, { ...before, steps }), [file.path, before, steps]);

  const whole: Box = { x: 0, y: 0, width: picture?.naturalWidth || 1, height: picture?.naturalHeight || 1 };
  const view = viewOf(steps, whole);
  const { width, height } = view;
  useLayoutEffect(() => sheet.current!.style.setProperty('--ratio', String(width / height)), [width, height]);
  useLayoutEffect(() => {
    if (!picture) return;
    const at = canvas.current!;
    const scale = Math.min(1, mostOnScreen / Math.max(width, height));
    [at.width, at.height] = [Math.max(1, width * scale), Math.max(1, height * scale)];
    const pen = at.getContext('2d')!;
    const ink = inkOf(sheet.current!);
    paint(pen, picture, whole, view, scale, live ? [...steps, live] : steps, ink);
    if (live?.tool === 'crop') paintCrop(pen, view, live, ink);
  });
  useLayoutEffect(() => {
    if (!writing) return;
    sheet.current!.style.setProperty('--x', String((writing.at[0]!.x - view.x) / width));
    sheet.current!.style.setProperty('--y', String((writing.at[0]!.y - view.y) / height));
  });

  /** A finger that leaves the picture draws along its edge. */
  function placeOf({ clientX, clientY }: { clientX: number; clientY: number }): { point: Point; size: number } {
    const seen = canvas.current!.getBoundingClientRect();
    const share = (at: number) => Math.min(1, Math.max(0, at));
    return { point: { x: view.x + share((clientX - seen.x) / seen.width) * width, y: view.y + share((clientY - seen.y) / seen.height) * height }, size: width / seen.width };
  }
  const draw = (next: Step | null) => setLive((drawn.current = next));
  function onPointerDown(event: PointerEvent): void {
    if (!picture || tool === 'text' || !event.isPrimary || event.button !== 0) return;
    canvas.current!.setPointerCapture(event.pointerId);
    const { point, size } = placeOf(event);
    draw({ tool, at: [point, point], size });
  }
  function onPointerMove(event: PointerEvent): void {
    const now = drawn.current;
    if (!now || !event.isPrimary) return;
    const { point } = placeOf(event);
    draw({ ...now, at: now.tool === 'pen' ? [...now.at, point] : [now.at[0]!, point] });
  }
  function onPointerUp(event: PointerEvent): void {
    const now = drawn.current;
    if (!now || !event.isPrimary) return;
    if (event.type === 'pointerup' && isMark(now)) setSteps((all) => [...all, now]);
    draw(null);
  }
  function write(): void {
    if (writing && isMark(writing)) setSteps([...steps, { ...writing, text: writing.text!.trim() }]);
    setWriting(null);
  }
  const undo = () => setSteps(steps.slice(0, -1));
  function onKeyDown(event: KeyboardEvent): void {
    if (writing || event.key !== 'z' || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    undo();
  }

  async function keep(): Promise<void> {
    if (!picture || steps.length === before.inIt.length && steps.every((step, at) => step === before.inIt[at])) return dialog.current!.close();
    const scale = Math.min(1, mostPicture.side / Math.max(width, height));
    const page = document.createElement('canvas');
    [page.width, page.height] = [Math.max(1, Math.floor(width * scale)), Math.max(1, Math.floor(height * scale))];
    try {
      paint(page.getContext('2d')!, picture, whole, view, scale, steps, inkOf(sheet.current!));
      let blob = await blobOf(page, file.mime === 'image/jpeg' ? 'image/jpeg' : 'image/png');
      if (blob && blob.size > mostPicture.bytes) blob = await blobOf(page, 'image/jpeg');
      if (!blob) throw new Error('No picture came of it.');
      const name = `${file.name.replace(/\.\w+$/, '')}.${blob.type === 'image/jpeg' ? 'jpg' : 'png'}`;
      await onKeep(new File([blob], name, { type: blob.type }), before.from, steps);
      dialog.current?.close();
    } catch {
      setWrong('notKept');
    }
  }

  return (
    <dialog ref={dialog} className="markup" aria-labelledby={heading} onClose={onClose} onKeyDown={onKeyDown}>
      <header>
        <h1 id={heading}>{t('box.markUp')}</h1>
        <Button kind="bare" icon={X} hint={t('chat.close')} onPress={() => dialog.current!.close()} />
      </header>
      <div className="desk">
        {/* Places on a picture are counted from the left in every language. */}
        <div ref={sheet} className="sheet" dir="ltr" hidden={!picture}>
          <canvas
            ref={canvas} role="img" aria-label={file.name} data-tool={tool} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}
            onClick={(event) => {
              if (!picture || tool !== 'text') return;
              const { point, size } = placeOf(event);
              setWriting({ tool, at: [point], size, text: '' });
            }}
          />
          {writing && (
            <input
              autoFocus dir="auto" aria-label={t('box.mark.text')} value={writing.text} onChange={({ currentTarget }) => setWriting({ ...writing, text: currentTarget.value })} onBlur={write}
              onKeyDown={(event) => {
                if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
                event.preventDefault();
                if (event.key === 'Enter') write();
                else setWriting(null);
              }}
            />
          )}
        </div>
      </div>
      {wrong && <p role="alert">{t(wrong === 'notKept' ? 'box.notMarked' : 'chat.pictureFailed')}</p>}
      <footer>
        {tools.map(([one, icon]) => <Button key={one} kind="bare" icon={icon} hint={t(`box.mark.${one}`)} on={tool === one} onPress={() => setTool(one)} />)}
        <span className="push" />
        <Button kind="bare" icon={Undo2} hint={t('box.mark.undo')} off={steps.length === 0} onPress={undo} />
        <Button kind="main" label={t('box.mark.done')} off={!picture} onPress={keep} />
      </footer>
    </dialog>
  );
}
