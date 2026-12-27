import type { AgentEvent } from '../protocol/events.ts';
import { tokensIn, withoutTokens } from '../protocol/identity.ts';

/**
 * The agent has the token of an account of `gh` in its environment, and any command may print it. Here it is taken out of all the agent tells, before it is
 * written down anywhere. Of an answer that comes in pieces the end is held back while it may be the beginning of one.
 */
export function unsaid(environment: Record<string, string>, pass: (event: AgentEvent) => void): (event: AgentEvent) => void {
  const tokens = tokensIn(environment);
  if (tokens.length === 0) return pass;
  type Piece = Extract<AgentEvent, { type: 'words' | 'thought' | 'writing' }>;
  const held = new Map<string, Piece>();
  const heldIn = (text: string) => Math.max(0, ...tokens.map((token) => {
    for (let length = Math.min(token.length - 1, text.length); length > 0; length--) if (text.endsWith(token.slice(0, length))) return length;
    return 0;
  }));
  const free = () => {
    const all = [...held.values()];
    held.clear();
    for (const one of all) pass(one);
  };
  return (event) => {
    if ((event.type === 'words' || event.type === 'thought' || event.type === 'writing') && event.add && !('full' in event && event.full !== undefined)) {
      const key = `${event.type} ${event.itemId}`;
      const last = held.get(key);
      const text = withoutTokens(`${last?.add ?? ''}${event.add}`, environment);
      held.delete(key);
      const kept = heldIn(text);
      const before = text.slice(0, text.length - kept);
      // Files are told once, with the first piece that is: also those that came with what was held back.
      const files = [last, event].flatMap((one) => (one?.type === 'words' ? (one.files ?? []) : []));
      const whole = { ...event, ...(files.length > 0 && { files }) };
      if (kept > 0) held.set(key, { ...whole, add: text.slice(text.length - kept), ...(before && files.length > 0 && { files: undefined }) });
      if (before) pass({ ...whole, add: before });
      return;
    }
    // Whatever comes next ends what was held: it was only alike.
    free();
    const whole = JSON.stringify(event);
    pass(tokens.some((token) => whole.includes(token)) ? (JSON.parse(withoutTokens(whole, environment)) as AgentEvent) : event);
  };
}
