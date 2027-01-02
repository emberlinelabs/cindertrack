import { activeOf, type Agent } from './agents.ts';
import { joined, lengthOf, without, type Span } from './axis.ts';

/** In milliseconds. `crew`: only its subagents worked; `you`: it waited for the person while nobody worked; `idle`: between its turns, or the computer slept. */
export interface Split { model: number; tools: number; crew: number; you: number; idle: number }

const within = (spans: Span[], of: Span[], whole: Span) => without(spans, without([whole], of));
export const waitsForPerson = ({ asks }: Agent, now: number): Span[] => asks.filter(({ by }) => by !== 'app' && by !== 'agent').map(({ from, to }) => ({ from, to: to ?? now }));

/** Where the time of these agents went. Each moment counts once: what somebody does counts before what somebody waits for. */
export function splitOf(agents: Agent[], now: number): Split {
  const ends = agents.map(({ to, asks }) => Math.max(to ?? now, ...asks.map((ask) => ask.to ?? now)));
  const whole = { from: Math.min(...agents.map(({ from }) => from)), to: Math.max(...ends) };
  if (agents.length === 0 || whole.to <= whole.from) return { model: 0, tools: 0, crew: 0, you: 0, idle: 0 };
  const worked = joined(agents.flatMap((one) => one.worked));
  const active = joined(agents.flatMap(activeOf));
  const tools = joined(agents.flatMap((one) => within(one.acts.filter(({ kind }) => kind !== 'helper').map(({ from, to }) => ({ from, to: to ?? now })), activeOf(one), whole)));
  const you = without(agents.flatMap((one) => waitsForPerson(one, now)), worked);
  return {
    tools: lengthOf(tools), model: lengthOf(without(active, tools)), crew: lengthOf(without(worked, active)), you: lengthOf(you), idle: lengthOf(without([whole], [...worked, ...you])),
  };
}
