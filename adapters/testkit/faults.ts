import { isDeepStrictEqual } from 'node:util';

import { AgentEventSchema, type AgentEvent } from '../../protocol/events.ts';

/** Everything that is wrong with a course of events, in words. `over`: the chat is closed, so nothing may be open any more. */
export function faultsOf(events: readonly AgentEvent[], over = false): string[] {
  const faults: string[] = [];
  const turns = new Map<string, 'open' | 'over'>();
  const items = new Map<string, { kind: string; open: boolean; settled: boolean; parent?: string }>();
  const asks = new Map<string, 'open' | 'over'>();
  let background: string[] = [];
  let hasBackground = false;

  const inBackground = (itemId: string | undefined): boolean =>
    itemId !== undefined && (background.includes(itemId) || inBackground(items.get(itemId)?.parent));
  const stillOpen = (when: string) => {
    for (const [itemId, item] of items) if (item.open && !inBackground(itemId)) faults.push(`act ${itemId} is still running ${when}`);
    if (!hasBackground) for (const [askId, state] of asks) if (state === 'open') faults.push(`ask ${askId} is still open ${when}`);
  };

  for (const event of events) {
    const written = JSON.stringify(event);
    const read = AgentEventSchema.safeParse(JSON.parse(written));
    if (!read.success || !isDeepStrictEqual(read.data, JSON.parse(written))) faults.push(`not as the protocol says: ${written.slice(0, 300)}`);
    if (written.includes('\uFFFD')) faults.push(`a letter was cut in two: ${written.slice(0, 300)}`);

    if (event.type === 'turn-began') {
      if (turns.has(event.turnId)) faults.push(`turn ${event.turnId} began twice`);
      if ([...turns.values()].includes('open')) faults.push(`turn ${event.turnId} began in another turn`);
      turns.set(event.turnId, 'open');
    } else if (event.type === 'turn-over') {
      if (turns.get(event.turnId) !== 'open') faults.push(`turn ${event.turnId} ended ${turns.has(event.turnId) ? 'twice' : 'and never began'}`);
      turns.set(event.turnId, 'over');
      stillOpen(`after turn ${event.turnId}`);
      if (event.how === 'failed' && !event.error?.text) faults.push(`turn ${event.turnId} failed and does not say why`);
      for (const [itemId, item] of items) if (!inBackground(itemId)) item.settled = true;
    } else if (event.type === 'words' || event.type === 'thought' || event.type === 'act') {
      const before = items.get(event.itemId);
      if (before && before.kind !== event.type) faults.push(`${event.itemId} is ${before.kind} and ${event.type}`);
      if (before?.settled) faults.push(`${event.type} ${event.itemId} was told again after its turn`);
      if (event.type === 'act' && before && !before.open) faults.push(`act ${event.itemId} goes on after its end`);
      items.set(event.itemId, { kind: event.type, open: event.type === 'act' && event.state === 'running', settled: false, parent: event.parent });
    } else if (event.type === 'ask') {
      if (asks.has(event.askId)) faults.push(`ask ${event.askId} was asked twice`);
      asks.set(event.askId, 'open');
    } else if (event.type === 'ask-over') {
      if (asks.get(event.askId) !== 'open') faults.push(`ask ${event.askId} is over ${asks.has(event.askId) ? 'twice' : 'and was never asked'}`);
      asks.set(event.askId, 'over');
    } else if (event.type === 'background') {
      hasBackground = event.items.length > 0;
      background = event.items.flatMap((item) => item.itemId ?? []);
    } else if (event.type === 'native-goal') {
      if (event.text !== null && !event.stands) faults.push('a goal does not say how it stands');
    }
  }
  if (over) {
    if (hasBackground) faults.push('something is still in the background at the end');
    background = [];
    hasBackground = false;
    stillOpen('at the end');
    for (const [turnId, state] of turns) if (state === 'open') faults.push(`turn ${turnId} never ended`);
  }
  return faults;
}

/** The agent's own words as a person reads them: pieces are added, a whole takes the place of what was there. */
export function wordsOf(events: readonly AgentEvent[]): string {
  const texts = new Map<string, string>();
  for (const event of events) {
    if (event.type === 'words' && event.who === 'agent' && !event.parent) texts.set(event.itemId, (event.full ?? texts.get(event.itemId) ?? '') + (event.add ?? ''));
  }
  return [...texts.values()].join('');
}
