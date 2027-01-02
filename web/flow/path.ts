import { activeOf, type Agent } from './agents.ts';
import { waitsForPerson } from './split.ts';

export interface Step {
  agent: Agent;
  /** `you`: it waited for the person. `idle`: nobody did anything. */
  is: 'work' | 'you' | 'idle';
  from: number;
  to: number;
  /** All would have been over so much sooner at most, had this subagent been quicker: then another one would have been waited for. */
  gain?: number;
}

/** What is told in two notes may lie a moment apart. */
const moment = 1000;
/** shortcut: of a longer way only the last so many are told, and nobody says so; a word for it, once a flow has so many turns. */
const most = 1000;

/**
 * Which work decided when all of it was over, from its beginning to its end: back from the end, always to whoever was waited for last. What is not on
 * it could have taken longer, and nothing would have ended later.
 */
export function pathOf(agents: Agent[], now: number): Step[] {
  const spans = new Map(agents.map((one) => [one, activeOf(one)]));
  const endOf = (one: Agent) => spans.get(one)!.at(-1)?.to ?? 0;
  const below = Map.groupBy(agents, ({ parent }) => parent);
  if (agents.length === 0) return [];
  let cur: Agent = agents.reduce((last, one) => (endOf(last) >= endOf(one) ? last : one));
  let at = endOf(cur);
  const steps: Step[] = [];
  const put = (step: Step) => {
    if (step.to <= step.from) return;
    const next = steps.at(-1);
    if (next && next.agent === step.agent && next.is === step.is && next.from - step.to < moment && step.gain === undefined) next.from = step.from;
    else steps.push(step);
  };
  let gain: number | undefined;
  for (let n = 0; n < most; n++) {
    const span: { from: number; to: number } | undefined = spans.get(cur)!.findLast(({ from }) => from < at);
    if (span && span.to >= at - moment) {
      // A subagent that was called in the middle of it may be what the next one waited for: it works on from there all the same.
      const called: number | undefined = steps.at(-1)?.agent.parent === cur ? steps.at(-1)!.from : undefined;
      put({ agent: cur, is: 'work', from: span.from, to: called === undefined ? at : Math.min(at, called), ...(gain !== undefined && { gain }) });
      [at, gain] = [span.from, undefined];
      continue;
    }
    const before = span?.to ?? -Infinity;
    const through: Agent[] = (below.get(cur) ?? []).filter((one) => spans.get(one)!.length > 0 && endOf(one) <= at + moment && endOf(one) > before).sort((a, b) => endOf(b) - endOf(a));
    const [last, second] = through;
    if (last) {
      put({ agent: cur, is: 'idle', from: endOf(last), to: at });
      gain = endOf(last) - Math.max(before, second ? endOf(second) : -Infinity, spans.get(last)![0]!.from);
      [cur, at] = [last, Math.min(at, endOf(last))];
      continue;
    }
    const { parent } = cur;
    // It had not begun yet, or waited for who called it: then that one is what it hung on.
    if (parent && (!span || spans.get(parent)!.some(({ from, to }) => from < at && to > before))) {
      [cur, gain] = [parent, undefined];
      if (spans.get(cur)!.some(({ from }) => from < at)) continue;
      break;
    }
    if (!span) break;
    const waited = waitsForPerson(cur, now).findLast(({ from, to }) => from < at && to > before);
    put({ agent: cur, is: waited ? 'you' : 'idle', from: before, to: at });
    at = before;
  }
  return steps.reverse();
}
