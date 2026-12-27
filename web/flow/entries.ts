import type { FlowAct, FlowAsk } from '../../protocol/stats.ts';
import { ownTool } from '../chat/own-tools.ts';
import type { Agent, FlowTurn } from './agents.ts';

/** One line of the log. */
export type Entry = { key: string; at: number; agent: Agent } & (
  | { is: 'act'; act: FlowAct }
  /** What it only looked at, one after the other. */
  | { is: 'looks'; acts: FlowAct[] }
  | { is: 'calls'; acts: FlowAct[] }
  | { is: 'ask'; ask: FlowAsk }
  | { is: 'asked'; turn: FlowTurn }
  | { is: 'over'; how: Exclude<FlowTurn['how'], 'running'> }
);
export const filters = ['all', 'runs', 'edits', 'failed'] as const;
export type Filter = (typeof filters)[number];

const isLook = ({ kind, state }: FlowAct) => (kind === 'read' || kind === 'search') && state === 'ok';
const isCall = ({ kind, text, state }: FlowAct) => state !== 'failed' && state !== 'refused' && (kind === 'helper' || ownTool('other', text) === 'helper_start');

function ofAgent(agent: Agent): Entry[] {
  const { key, act: its, acts, asks, turns, to } = agent;
  const entries: Entry[] = turns.flatMap((turn): Entry[] => (turn.asked === null ? [] : [{ key: `${key} ${turn.id}`, at: turn.from, agent, is: 'asked', turn }]));
  for (const ask of asks) if (ask.by !== 'app') entries.push({ key: `${key} ${ask.id}`, at: ask.to ?? ask.from, agent, is: 'ask', ask });
  // Of what stands together the order is that of the acts: an answer in between parts nothing.
  let together: { is: 'looks' | 'calls' | null; acts: FlowAct[] } = { is: null, acts: [] };
  for (const act of acts) {
    const is = isLook(act) ? 'looks' : isCall(act) ? 'calls' : null;
    if (is && together.is === is) { together.acts.push(act); continue; }
    together = { is, acts: [act] };
    const its = { key: `${key} ${act.id}`, at: act.from, agent };
    entries.push(is ? { ...its, is, acts: together.acts } : { ...its, is: 'act', act });
  }
  const how = its ? (its.state === 'ok' ? 'done' : its.state === 'failed' || its.state === 'lost' ? its.state : null) : (turns.at(-1)?.how ?? null);
  if (to !== null && !agent.awaits && how && how !== 'running' && (its || turns.length > 0)) entries.push({ key: `${key} over`, at: to, agent, is: 'over', how });
  // An end stands behind what ended at the same moment, for the sort keeps the order.
  return entries.map((one) => (one.is === 'looks' && one.acts.length === 1 ? { key: one.key, at: one.at, agent, is: 'act' as const, act: one.acts[0]! } : one)).sort((a, b) => a.at - b.at);
}

/** What everybody did, or one of them; the oldest first. */
export const entriesOf = (agents: Agent[]): Entry[] => (agents.length === 1 ? ofAgent(agents[0]!) : agents.flatMap(ofAgent).sort((a, b) => a.at - b.at));

export function isOf(filter: Filter, entry: Entry): boolean {
  switch (filter) {
    case 'all': return true;
    case 'runs': return entry.is === 'act' && entry.act.kind === 'run';
    case 'edits': return entry.is === 'act' && entry.act.kind === 'change';
    case 'failed': return (entry.is === 'act' && entry.act.state === 'failed') || (entry.is === 'over' && (entry.how === 'failed' || entry.how === 'lost'));
  }
}
