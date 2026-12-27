import { useEffect, useRef, useState } from 'react';
import { clockOf, goneFor } from '../list/times.ts';
import { dated, facts, t, took } from '../words/words.ts';
import { cuts, laneOf, timeOf, type Agent } from './agents.ts';
import { ticksOf, type Axis } from './axis.ts';

/** Whole minutes as soon as there is one: these are looked over, not measured. */
export const lasted = (milliseconds: number): string => took(milliseconds < 60_000 ? milliseconds : Math.floor(milliseconds / 60_000) * 60_000);

const inPart =(part: number) => `${(part * 100).toFixed(2)}%`;

/** When each agent worked, waited and failed. What it shows stands beside it in words. */
export function Lane({ agent, axis, now }: { agent: Agent; axis: Axis; now: number }) {
  return (
    <span className="flow-lane" aria-hidden="true">
      {axis.breaks.map(({ from, at, until }) => <i key={from} data-kind="break" style={{ insetInlineStart: inPart(at), inlineSize: inPart(until - at) }} />)}
      {laneOf(agent, axis, now).map(({ kind, from, to }) => <i key={`${kind} ${from}`} data-kind={kind} style={{ insetInlineStart: inPart(from / cuts), inlineSize: inPart((to - from) / cuts) }} />)}
    </span>
  );
}

/** The lane for whoever does not see it. */
export function laneWords(agent: Agent, now: number): string {
  const waited = agent.asks.filter(({ by }) => by !== 'app' && by !== 'agent').reduce((sum, { from, to }) => sum + (to ?? now) - from, 0);
  const failed = agent.acts.filter(({ state }) => state === 'failed').length;
  return facts(t('flow.worked', { time: lasted(timeOf(agent)) }), waited >= 1000 && t('flow.waited', { time: lasted(waited) }), failed > 0 && t('flow.fails', { count: failed }));
}

/** The time over the lanes. `isLive`: its end is now. */
export function Times({ axis, now, isLive }: { axis: Axis; now: number; isLive: boolean }) {
  const row = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(400);
  useEffect(() => {
    const size = new ResizeObserver(([one]) => setWidth(Math.max(1, Math.round(one!.contentRect.width))));
    size.observe(row.current!);
    return () => size.disconnect();
  }, []);
  const isOneDay = new Date(axis.from).toDateString() === new Date(axis.to).toDateString();
  const clock = (time: number) => (isOneDay ? dated(time, { hour: '2-digit', minute: '2-digit' }) : clockOf(time, now));
  // A letter of these is about seven wide, and what stands beside it keeps away by two.
  const room = ((clock(axis.from).length + 2) * 7) / width;
  const ends = [clock(axis.from), clock(axis.to)];
  return (
    <div className="flow-times" aria-hidden="true" ref={row}>
      {/* Within one minute there is nothing to tell apart. */}
      {ticksOf(axis, room).filter(({ time, gone, edge }) => edge || gone || !ends.includes(clock(time))).map(({ at, time, gone, edge }) => (
        <small key={edge ?? time} data-edge={edge} data-gone={gone && ''} title={gone ? t('flow.nothing', { time: lasted(gone) }) : undefined} style={{ insetInlineStart: edge === 'end' ? undefined : inPart(at) }}>
          {gone ? goneFor(gone) : edge === 'end' && isLive ? t('flow.now') : clock(time)}
        </small>
      ))}
    </div>
  );
}
