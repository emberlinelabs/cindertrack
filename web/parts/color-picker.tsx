import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { Button } from './button.tsx';
import { hexIn, hexOf, hueOf, type Hue } from './colour-sums.ts';
import { Field } from './field.tsx';
import { Over } from './over.tsx';
import './color-picker.css';

interface PickerWords { code: string; hue: string; area: string; wrong: string }
interface ColorPickerProps { name: string; value: string; onChange: (hex: string) => void; samples?: string[]; words: PickerWords }
const within = (value: number) => Math.min(1, Math.max(0, value));

/** A colour of one's own, as six signs behind a hash: its sample on a button, and behind it an area, a rail of hues, its code and some to begin with. */
export function ColorPicker(its: ColorPickerProps) {
  const paint = (element: HTMLElement | null) => element?.style.setProperty('--sample', its.value);
  return <Over button={<Button icon={<i className="color-sample" ref={paint} />} label={its.value.toUpperCase()} name={`${its.name} ${its.value.toUpperCase()}`} />} kind="dialog" name={its.name} focus="by-key">{() => <Panel {...its} />}</Over>;
}

function Panel({ value, onChange, samples = [], words }: ColorPickerProps) {
  // Kept as it is turned: black and grey have no hue of their own, and the rail must not jump for them.
  const [now, setNow] = useState<Hue>(() => hueOf(value));
  const [typed, setTyped] = useState(value);
  const area = useRef<HTMLDivElement>(null);
  const become = (next: Hue) => { setNow(next); setTyped(hexOf(next)); onChange(hexOf(next)); };
  useEffect(() => {
    const { style } = area.current!;
    style.setProperty('--full-hue', hexOf({ hue: now.hue, full: 1, bright: 1 }));
    style.setProperty('--full', String(now.full));
    style.setProperty('--bright', String(now.bright));
  }, [now]);
  const toPointer = ({ currentTarget, clientX, clientY }: PointerEvent) => {
    const box = currentTarget.getBoundingClientRect();
    become({ ...now, full: within((clientX - box.x) / box.width), bright: within(1 - (clientY - box.y) / box.height) });
  };
  const byKey = (event: KeyboardEvent) => {
    const [full, bright] = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[event.key] ?? [0, 0];
    if (!full && !bright) return;
    event.preventDefault();
    const step = event.shiftKey ? 0.1 : 0.01;
    become({ ...now, full: within(now.full + full! * step), bright: within(now.bright + bright! * step) });
  };
  const wrong = hexIn(typed) === null;
  return (
    <div className="color-picker">
      <div
        ref={area} className="area" dir="ltr" role="slider" tabIndex={0} data-first="" aria-label={words.area} aria-valuenow={Math.round(now.full * 100)} aria-valuetext={typed} onKeyDown={byKey}
        onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); toPointer(event); }} onPointerMove={(event) => { if (event.buttons > 0) toPointer(event); }}
      ><i /></div>
      <input className="hues" dir="ltr" type="range" min={0} max={359} aria-label={words.hue} value={Math.round(now.hue)} onChange={({ target }) => become({ ...now, hue: Number(target.value) })} />
      <Field label={words.code} value={typed} {...(wrong && { wrong: words.wrong })} onChange={(text) => { setTyped(text); const hex = hexIn(text); if (hex) { setNow(hueOf(hex)); onChange(hex); } }} />
      {samples.length > 0 && <div className="samples">{samples.map((hex) => <button key={hex} type="button" aria-label={hex} aria-pressed={hex === value} ref={(element) => element?.style.setProperty('--sample', hex)} onClick={() => become(hueOf(hex))} />)}</div>}
    </div>
  );
}
