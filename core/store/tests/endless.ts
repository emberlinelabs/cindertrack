import type { AgentEvent, NumberedEvent } from '../../../protocol/events.ts';
import { openStore } from '../open.ts';
import { addChat, began, numbered, over, says } from './help.ts';

/** The first `count` events of a chat without an end. */
export function course(count: number): NumberedEvent[] {
  const events: AgentEvent[] = [];
  for (let turn = 0; events.length < count; turn++) {
    events.push(
      began(`t${turn}`), says(`w${turn}`, 'one '), says(`w${turn}`, 'two '),
      { type: 'act', itemId: `a${turn}`, act: { kind: 'run', command: 'ls' }, state: 'running' },
      { type: 'act', itemId: `a${turn}`, act: { kind: 'run', command: 'ls' }, state: 'ok' },
      says(`w${turn}`, 'ba'), over(`t${turn}`),
    );
  }
  return numbered(events.slice(0, count));
}

// Run by itself it folds into the file it is given until it is killed, and says after each transaction how far it is.
if (import.meta.main) {
  const store = openStore(process.argv[2]!);
  addChat(store);
  store.beginRun('c', 'run-1');
  const events = course(1_000_000);
  for (let at = 0; at < events.length; at += 3) {
    store.foldEvents('c', 0, events.slice(at, at + 3));
    process.stdout.write(`${at + 3}\n`);
  }
}
