import { useEffect, useRef } from 'react';
import { dated } from '../words/words.ts';
import { Items, move } from './menu.tsx';
import './time-picker.css';

const two = (part: number) => String(part).padStart(2, '0');
/** Every `step` minutes of a day, and the time that stands now, which may be none of those. Written as the field of the browser has it, "09:30". */
export function timesOf(step: number, now = '', min = '00:00', max = '23:59'): string[] {
  const all = Array.from({ length: Math.ceil(1440 / step) }, (_, at) => `${two(Math.floor((at * step) / 60))}:${two((at * step) % 60)}`);
  return [...new Set([...all, ...(now ? [now] : [])])].filter((time) => time >= min && time <= max).sort();
}

/** The times of a day, to choose one; the one that holds is in sight. Any other is typed into the field it belongs to. */
export function TimeList({ value, min, max, step = 30, name, onPick, close }: { value: string; min?: string | undefined; max?: string | undefined; step?: number; name: string; onPick: (time: string) => void; close: () => void }) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    // Once what it lies in has opened, and has given the focus to the first one.
    const frame = requestAnimationFrame(() => {
      const it = list.current!;
      const on = it.querySelector<HTMLElement>('[aria-checked="true"]');
      if (!on) return;
      if (it.contains(document.activeElement)) on.focus({ preventScroll: true });
      // Only this list rolls, and nothing around it.
      it.scrollTop = on.offsetTop - (it.clientHeight - on.offsetHeight) / 2;
    });
    return () => cancelAnimationFrame(frame);
  }, []);
  const items = timesOf(step, value, min, max).map((time) => {
    const [hour, minute] = time.split(':').map(Number) as [number, number];
    return { label: dated(new Date(2026, 0, 1, hour, minute), { hour: 'numeric', minute: '2-digit' }), on: time === value, onPress: () => onPick(time) };
  });
  return <div ref={list} className="time-picker" role="menu" aria-label={name} onKeyDown={(event) => move(event, false)}><Items items={items} find={false} close={close} /></div>;
}
