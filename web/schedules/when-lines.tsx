import { useEffect, useState, type ReactNode } from 'react';
import { TimesSchema, type Begins } from '../../protocol/rounds.ts';
import { ask } from '../live/ask.ts';
import { Field } from '../parts/field.tsx';
import { MomentField } from '../parts/moment-field.tsx';
import { PickOne } from '../parts/select.tsx';
import { Line } from '../settings/pieces.tsx';
import { t } from '../words/words.ts';
import { whyNot } from './ask.ts';
import type { Draft } from './draft.ts';
import { againOf, cronOf, momentWords, nameOfWeekday, steps, whenWords, zoneHere, type Again } from './when.ts';

const two = (part: number) => String(part).padStart(2, '0');
/** The next full hour, as the clock on the wall has it. */
function soon(): string {
  const at = new Date(Date.now() + 3_600_000);
  return `${at.getFullYear()}-${two(at.getMonth() + 1)}-${two(at.getDate())}T${two(at.getHours())}:00`;
}
const days = [1, 2, 3, 4, 5, 6, 0];

/** When it begins, and right under it what that comes to. */
export function WhenLines({ begins, zone, onChange }: { begins: Begins; zone: string; onChange: (part: Partial<Draft>) => void }) {
  // Whoever writes a cron of their own goes on doing so, also while it reads like one of ours.
  const [isOwn, setOwn] = useState(begins.kind === 'clock' && againOf(begins.cron).how === 'own');
  // Another time is one on the clock here.
  const set = (next: Begins) => onChange({ begins: next, zone: zoneHere(), lateMinutes: null });
  const choose = (kind: Begins['kind']) => {
    if (kind === begins.kind) return;
    setOwn(false);
    set(kind === 'clock' ? { kind, cron: '0 9 * * 1-5' } : kind === 'once' ? { kind, at: soon() } : kind === 'github' ? { kind, what: 'checks' } : { kind });
  };
  return (
    <>
      <Line name={t('schedule.begins')}>
        <PickOne name={t('schedule.begins')} value={begins.kind} options={(['clock', 'once', 'github', 'call', 'hand'] as const).map((value) => ({ value, label: t(`schedule.kinds.${value}`) }))} onChange={choose} />
        {begins.kind === 'github' && <PickOne name={t('schedule.what')} value={begins.what} options={(['checks', 'review'] as const).map((value) => ({ value, label: t(`schedule.whats.${value}`) }))} onChange={(what) => set({ kind: 'github', what })} />}
        {begins.kind === 'once' && <MomentField type="datetime-local" aria-label={t('schedule.date')} value={begins.at} onChange={(event) => event.target.value && set({ kind: 'once', at: event.target.value.slice(0, 16) })} />}
      </Line>
      {begins.kind === 'clock' && <AgainLine again={isOwn ? { how: 'own', cron: begins.cron } : againOf(begins.cron)} onChange={(again) => { setOwn(again.how === 'own'); set({ kind: 'clock', cron: cronOf(again) }); }} />}
      <Comes begins={begins} zone={zone} />
    </>
  );
}

function AgainLine({ again, onChange }: { again: Again; onChange: (again: Again) => void }) {
  const time = 'time' in again ? again.time : '09:00';
  const choose = (how: Again['how']) => onChange(how === 'hours' ? { how, every: 1 } : how === 'own' ? { how, cron: cronOf(again) } : how === 'weekly' ? { how, time, day: 1 } : { how, time });
  return (
    <>
      <Line name={t('schedule.again')}>
        <PickOne name={t('schedule.again')} value={again.how} options={(['hours', 'daily', 'weekdays', 'weekly', 'own'] as const).map((value) => ({ value, label: t(`schedule.agains.${value}`) }))} onChange={choose} />
        {again.how === 'hours' && <PickOne name={t('schedule.every')} value={String(again.every)} options={steps.map((every) => ({ value: String(every), label: t('schedule.everyHours', { count: every }) }))} onChange={(every) => onChange({ how: 'hours', every: Number(every) })} />}
        {again.how === 'weekly' && <PickOne name={t('schedule.day')} value={String(again.day)} options={days.map((day) => ({ value: String(day), label: nameOfWeekday(day) }))} onChange={(day) => onChange({ ...again, day: Number(day) })} />}
        {'time' in again && <MomentField type="time" aria-label={t('schedule.at')} value={again.time} onChange={(event) => event.target.value && onChange({ ...again, time: event.target.value })} />}
      </Line>
      {again.how === 'own' && <div className="schedule-text schedule-cron"><Field label={t('schedule.cron')} value={again.cron} onChange={(cron) => onChange({ how: 'own', cron })} /></div>}
    </>
  );
}

/** The next times as the core reckons them, or why there are none. */
function Comes({ begins, zone }: { begins: Begins; zone: string }) {
  const [said, setSaid] = useState<{ key: string; text: ReactNode; isWrong: boolean } | null>(null);
  const isTimed = begins.kind === 'clock' || begins.kind === 'once';
  const key = JSON.stringify([begins, zone]);
  useEffect(() => {
    if (!isTimed) return;
    let isMeant = true;
    const say = (text: string, isWrong: boolean) => isMeant && setSaid({ key, text, isWrong });
    ask(TimesSchema, '/api/rounds/times', { method: 'POST', body: { begins: JSON.parse(key)[0], zone } }).then(
      ({ next }) => {
        const now = Date.now();
        if (next.length === 0) return say(t('schedule.wrong.passed'), true);
        say(next.length === 1 ? t('schedule.nextOne', { time: momentWords(next[0]!, now) }) : t('schedule.nextThree', { times: next.map((at) => momentWords(at, now).replaceAll(' ', '\u00a0')).join('\u00a0· ') }), false);
      },
      (error) => say(whyNot(error), true),
    );
    return () => void (isMeant = false);
  }, [key, zone, isTimed]);
  if (begins.kind === 'github') return <p className="schedule-comes">{t('schedule.githubNote')}</p>;
  if (begins.kind === 'call') return <p className="schedule-comes">{t('schedule.callNote')}</p>;
  if (!isTimed || !said) return null;
  return <p className="schedule-comes" role={said.isWrong ? 'alert' : 'status'} data-wrong={said.isWrong || undefined}>{zone !== zoneHere() && `${whenWords(begins, zone)}. `}{said.text}</p>;
}
