import { useState, type CSSProperties, type ReactNode } from 'react';
import type { FlowAct } from '../../protocol/stats.ts';
import { lineOf } from '../chat/act-words.ts';
import { squaresOf } from '../chat/context-parts.ts';
import { toldAs } from '../crew/told-as.ts';
import { ownBeside, placeOfChat } from '../crew/where.ts';
import { addressOf } from '../frame/place.ts';
import { ModelName } from '../goals/names.ts';
import { Button } from '../parts/button.tsx';
import { Badge } from '../parts/badge.tsx';
import { Choice } from '../parts/choice.tsx';
import { Logo } from '../parts/logo.tsx';
import { Mark } from '../parts/mark.tsx';
import { Pane } from '../parts/pane.tsx';
import { moneyOf, partOf } from '../stats/numbers.ts';
import { facts, moment, number, share, short, t, took } from '../words/words.ts';
import { nameOf } from './agent-line.tsx';
import { isWaiting, type Agent, type FlowTurn } from './agents.ts';
import type { Axis } from './axis.ts';
import { lasted, Times } from './lane.tsx';
import { pathOf } from './path.ts';
import { splitOf, waitsForPerson, type Split } from './split.ts';
import { toldOf } from './told-of.ts';
import './views.css';

export interface SumsProps { agents: Agent[]; picked: Agent | null; axis: Axis; now: number; onPick(key: string): void }
export interface StepsProps { agents: Agent[]; axis: Axis; now: number; isLive: boolean }
export interface CostsProps { agents: Agent[] }

/** A bar at its place on the axis, no shorter than one can see. */
const placed = (axis: Axis, from: number, to: number): CSSProperties => {
  const at = Math.min(0.99, axis.place(from));
  return { insetInlineStart: `${(at * 100).toFixed(2)}%`, inlineSize: `${(Math.max(0, axis.place(to) - at) * 100).toFixed(2)}%` };
};
const wayTo = ({ act, chat: { chatId, parentChatId } }: Agent, itemId?: string) => addressOf(act ? ownBeside(chatId, act.id, itemId) : placeOfChat({ id: chatId, parentChatId }, itemId));

/* Where the time went, and what decided the end */

const kinds = ['model', 'tools', 'crew', 'you'] as const satisfies (keyof Split)[];
const ticks = 60;

/** Under the lanes: what the time was spent on, and the way from the beginning to the end over whoever was waited for last. */
export function FlowSums({ agents, picked, axis, now, onPick }: SumsProps) {
  const some = picked ? [picked] : agents;
  const split = splitOf(some, now);
  const all = kinds.reduce((sum, kind) => sum + split[kind], 0);
  const shown = kinds.filter((kind) => split[kind] >= 1000);
  const waits = some.flatMap((one) => waitsForPerson(one, now)).map(({ from, to }) => to - from).filter((time) => time >= 1000);
  // With one agent at work the end was decided by it alone.
  const steps = picked || agents.length < 2 ? [] : pathOf(agents, now);
  const long = steps.reduce((sum, { from, to }) => sum + to - from, 0);
  const best = steps.reduce((most, { gain = 0 }) => Math.max(most, gain), 0);
  const cells = squaresOf(shown.map((kind) => split[kind]), all, ticks).flatMap((count, at) => Array<string>(Math.max(0, count)).fill(shown[at]!));
  return (
    <div className="flow-sums">
      {shown.length > 0 && (
        <Pane name={t('path.split')} note={picked ? <bdi>{nameOf(picked)}</bdi> : undefined} end={split.idle >= 1000 && t('path.idle', { time: lasted(split.idle) })}>
          <div className="time-split">
            <div className="ticks" aria-hidden="true">{cells.map((kind, at) => <i key={at} data-kind={kind} />)}</div>
            <dl>{shown.map((kind) => <div key={kind} data-kind={kind}><dt>{t(`path.kinds.${kind}`)}</dt><dd><b>{lasted(split[kind])}</b> <small>{share(split[kind] / all)}</small></dd></div>)}</dl>
            {waits.length > 0 && <p><Mark state="asks" /> {facts(t('path.waits', { count: waits.length }), t('path.longest', { time: lasted(Math.max(...waits)) }))}</p>}
          </div>
        </Pane>
      )}
      {steps.length > 1 && (
        <Pane name={t('path.name')} note={lasted(long)} foot={best >= 1000 && <p>{t('path.gain', { time: lasted(best) })}</p>}>
          <ol className="path">
            {steps.map(({ agent, is, from, to, gain }, at) => (
              <li key={`${agent.key} ${from}`} data-is={is}>
                {is === 'work' ? <Logo of={agent.chat.adapter} /> : <Mark state={is === 'you' ? 'asks' : 'queued'} />}
                {is === 'work' ? <button type="button" onClick={() => onPick(agent.key)}><bdi>{nameOf(agent)}</bdi></button> : <span>{t(is === 'you' ? 'path.kinds.you' : 'path.nobody')}</span>}
                {gain === best && best >= 1000 && <Badge>{t('path.longestStep')}</Badge>}
                <time>{lasted(to - from)}</time>
                <span className="track" aria-hidden="true"><i style={placed(axis, from, to)} data-first={at === 0 || undefined} /></span>
              </li>
            ))}
          </ol>
        </Pane>
      )}
    </div>
  );
}

/* Every step on one axis */

interface Row { key: string; agent: Agent; act: FlowAct | null; from: number; to: number; isOpen: boolean; name: ReactNode; href: string; kind: 'run' | 'look' | 'edit' | 'call' | 'you'; hasFailed: boolean }
const filters = ['all', 'slow', 'run', 'call', 'failed'] as const;
type Filter = (typeof filters)[number];
const atFirst = 60;
/** What takes less is not slow, whatever it is beside. */
const slowFrom = 10_000;
const kindOf = ({ kind }: FlowAct): Row['kind'] => (kind === 'helper' ? 'call' : kind === 'change' ? 'edit' : kind === 'read' || kind === 'search' || kind === 'fetch' ? 'look' : 'run');

function rowsOf(agents: Agent[], now: number): Row[] {
  return agents.flatMap((agent) => [
    ...agent.acts.filter((act) => act.kind === 'helper' || !isWaiting(act)).map((act): Row => {
      const { before, what, after, isCode } = lineOf(toldOf(act));
      return { key: `${agent.key} ${act.id}`, agent, act, from: act.from, to: act.to ?? now, isOpen: act.to === null, name: act.kind === 'plan' ? t('act.plan') : <>{before}{isCode ? <code>{what}</code> : <bdi>{what}</bdi>}{after}</>, href: wayTo(agent, act.id), kind: kindOf(act), hasFailed: act.state === 'failed' };
    }),
    ...agent.asks.filter(({ by }) => by !== 'app' && by !== 'agent').map((ask): Row => ({ key: `${agent.key} ${ask.id}`, agent, act: null, from: ask.from, to: ask.to ?? now, isOpen: ask.to === null, name: t(ask.to === null ? 'flow.askOpen' : 'flow.ask'), href: wayTo(agent, ask.id), kind: 'you', hasFailed: false })),
  ]).sort((a, b) => a.from - b.from);
}

/** Each command, file, subagent and question as a line with its length at its place in time; the slowest says so. */
export function FlowSteps({ agents, axis, now, isLive }: StepsProps) {
  const [filter, setFilter] = useState<Filter>('all');
  const [most, setMost] = useState(atFirst);
  const rows = rowsOf(agents, now);
  const isOf = (one: Filter, { kind, hasFailed, from, to }: Row) => one === 'all' || (one === 'failed' ? hasFailed : one === 'slow' ? to - from >= slowFrom : kind === one);
  const counts = new Map(filters.map((one) => [one, rows.filter((row) => isOf(one, row)).length]));
  const found = rows.filter((row) => isOf(filter, row));
  const shown = found.slice(-most);
  const slowest = found.reduce<Row | null>((long, row) => (row.kind !== 'you' && row.to - row.from >= slowFrom && (!long || row.to - row.from > long.to - long.from) ? row : long), null);
  const several = agents.length > 1;
  return (
    <div className="flow-steps">
      <Choice name={t('flow.filter.name')} look="pills" value={filter} options={filters.filter((one) => one === 'all' || one === filter || counts.get(one)! > 0).map((value) => ({ value, label: `${t(`path.filter.${value}`)} ${number(counts.get(value)!)}` }))} onChange={(next) => { setFilter(next); setMost(atFirst); }} />
      <div className="steps-head"><span>{t('path.step')}</span><Times axis={axis} now={now} isLive={isLive} /><span>{t('flow.columns.time')}</span></div>
      {found.length > shown.length && <Button kind="bare" label={t('flow.before', { count: found.length - shown.length })} onPress={() => setMost(most + 2 * atFirst)} />}
      <ol>
        {shown.map((row) => (
          <li key={row.key} data-kind={row.kind} data-wrong={row.hasFailed || undefined}>
            <span className="what">{row.kind === 'you' ? <Mark state="asks" /> : row.hasFailed ? <Mark state="failed" label={t('flow.how.failed')} /> : <Logo of={row.agent.chat.adapter} />}<a href={row.href}>{row.name}</a>{several && <small><bdi>{nameOf(row.agent)}</bdi></small>}</span>
            <span className="track" aria-hidden="true"><i style={placed(axis, row.from, row.to)} data-open={row.isOpen || undefined} /></span>
            <time>{row === slowest && <Badge>{t('path.slowest')}</Badge>}{took(row.to - row.from)}</time>
          </li>
        ))}
      </ol>
    </div>
  );
}

/* What each turn used */

const measures = ['share', 'price', 'tokens'] as const;
type Measure = (typeof measures)[number];
const said: Record<Measure, (value: number) => string> = { share: partOf, price: moneyOf, tokens: short };

/** Each turn begins where the one before it ended, so that the last one ends at the sum. */
export function FlowCosts({ agents }: CostsProps) {
  const turns = agents.flatMap((agent) => agent.turns.map((turn) => ({ agent, turn }))).sort((a, b) => a.turn.from - b.turn.from);
  const has = measures.filter((one) => turns.some(({ turn }) => (turn[one] ?? 0) > 0));
  const [wanted, setMeasure] = useState<Measure>('share');
  const measure = has.includes(wanted) ? wanted : (has[0] ?? 'tokens');
  const all = turns.reduce((sum, { turn }) => sum + (turn[measure] ?? 0), 0);
  const unknown = turns.filter(({ turn }) => turn[measure] === null && turn.tokens > 0).length;
  const largest = turns.reduce((most, { turn }) => Math.max(most, turn[measure] ?? 0), 0);
  if (all === 0) return <p className="flow-note">{t('path.noCost')}</p>;
  let before = 0;
  return (
    <div className="flow-costs">
      <header>
        <p><b>{said[measure](all)}</b> <small>{t('path.costOf', { count: turns.length })}</small></p>
        {has.length > 1 && <Choice name={t('path.measure')} value={measure} options={has.map((value) => ({ value, label: t(`path.measures.${value}`) }))} onChange={setMeasure} />}
      </header>
      <ol>
        {turns.map(({ agent, turn }) => {
          const value = turn[measure] ?? 0;
          const at = before;
          before += value;
          return (
            <li key={`${agent.key} ${turn.id}`}>
              <span className="what"><Logo of={agent.chat.adapter} /><a href={wayTo(agent, turn.id)}><bdi>{askedIn(turn) ?? nameOf(agent)}</bdi></a><small>{facts(moment(turn.from), agent.parent && nameOf(agent))}{turn.model && <>{t('state.comma')}<ModelName adapter={agent.chat.adapter} model={turn.model} /></>}</small></span>
              <span className="track" aria-hidden="true"><i style={{ insetInlineStart: `${(Math.min(0.99, at / all) * 100).toFixed(2)}%`, inlineSize: `${((value / all) * 100).toFixed(2)}%` }} data-most={value === largest || undefined} /></span>
              <b>{value === largest && turns.length > 1 && <Badge>{t('path.most')}</Badge>}{turn[measure] === null ? '–' : said[measure](value)}</b>
            </li>
          );
        })}
      </ol>
      {unknown > 0 && <p className="flow-note">{t('path.unknown', { count: unknown })}</p>}
    </div>
  );
}

/** What the app told the agent is no wish of the person, and stands in English. */
const askedIn = ({ asked, byApp }: FlowTurn): string | null | undefined => (byApp ? toldAs({ from: 'app', text: asked! })?.line : asked);
