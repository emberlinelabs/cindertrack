import { CalendarDays, Clock } from 'lucide-react';
import { useRef, useState, type ComponentProps } from 'react';
import { t } from '../words/words.ts';
import { Button } from './button.tsx';
import { Calendar } from './date-picker.tsx';
import { Over } from './over.tsx';
import { TimeList, timesOf } from './time-picker.tsx';
import './moment-field.css';

/** As if it was typed: React and the form around it hear of it in the same way. */
function put(field: HTMLInputElement, value: string): void {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

/**
 * A day, a time or both. It is the field of the browser, with its keys, its checks and, under a finger, the wheel of the system; only where there is a mouse its
 * calendar is ours. `onPicked`: something was chosen there, for a field that keeps itself when one leaves it.
 */
export function MomentField({ type, onPicked, ...its }: ComponentProps<'input'> & { type: 'date' | 'time' | 'datetime-local'; onPicked?: (value: string) => void }) {
  const field = useRef<HTMLInputElement>(null);
  const [, draw] = useState(0);
  const now = () => field.current?.value ?? '';
  const pick = (value: string) => {
    put(field.current!, value);
    onPicked?.(value);
    draw((count) => count + 1);
  };
  const [min, max] = [String(its.min ?? ''), String(its.max ?? '')];
  const hasDay = type !== 'time';
  const within = (one: string) => (min && one < min ? min : max && one > max ? max : one);
  /** A day and a time within the limits. Too early it is the next half hour there is: the limit itself may be a minute from now, and over before one has pressed. */
  const moment = (day: string, time: string) => {
    const one = `${day}T${time}`;
    return min && one < min ? `${min.slice(0, 11)}${timesOf(30, '', min.slice(11, 16))[0] ?? min.slice(11, 16)}` : within(one).slice(0, 16);
  };
  return (
    <span className="moment-field">
      <input {...its} ref={field} type={type} />
      <Over button={<Button icon={hasDay ? CalendarDays : Clock} hint={t(hasDay ? 'parts.calendar' : 'parts.times')} off={Boolean(its.disabled || its.readOnly)} />} kind="dialog" name={t(hasDay ? 'parts.calendar' : 'parts.times')} focus="always">
        {(close) => {
          const [day = '', time = ''] = type === 'time' ? ['', now()] : now().split('T');
          // Without a day a time is one of today, or of the first day there may be.
          const dayOf = day || within(new Date().toLocaleDateString('sv')).slice(0, 10);
          const isEdge = (edge: string) => type === 'time' || dayOf === edge.slice(0, 10);
          const timeIn = (edge: string) => (type === 'time' ? edge.slice(0, 5) : edge.slice(11, 16)) || undefined;
          return (
            <div className="moment-of">
              {hasDay && <Calendar value={day} min={min.slice(0, 10) || undefined} max={max.slice(0, 10) || undefined} onPick={(next) => { pick(type === 'date' ? next : moment(next, time || '09:00')); if (type === 'date') close(); }} />}
              {type !== 'date' && <TimeList key={dayOf} name={t('parts.times')} value={time.slice(0, 5)} min={isEdge(min) ? timeIn(min) : undefined} max={isEdge(max) ? timeIn(max) : undefined} close={close} onPick={(next) => pick(type === 'time' ? next : moment(dayOf, next))} />}
            </div>
          );
        }}
      </Over>
    </span>
  );
}
