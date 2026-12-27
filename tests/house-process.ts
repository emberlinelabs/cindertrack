// A core in a process of its own, for tests of the web app: `fork` it and send `{ id, call, args }`; it answers `{ id, result }`.
import type { AgentEvent } from '../protocol/events.ts';
import { openHouse } from '../core/tests/house.ts';

const house = await openHouse({
  // As much of an agent as a page can see: it takes the message, and the turn runs on.
  async act(action) {
    if (action.type !== 'send') return;
    const { id, text } = action.message;
    house.tell(action.chatId, { type: 'turn-began', turnId: `turn-${id}` }, { type: 'words', itemId: id, who: 'person', full: text });
  },
});

const calls: Record<string, (...args: any[]) => unknown> = {
  pair: () => house.pair(),
  addChat: (id: string) => house.addChat(id),
  tell: (chatId: string, events: AgentEvent[]) => house.tell(chatId, ...events),
  rows: (chatId: string) => house.store.olderRows(chatId, Number.MAX_SAFE_INTEGER, 1000).items,
  ask: (where: string, token: string) => house.ask(where, { token }),
};
process.on('message', async ({ id, call, args }: { id: number; call: string; args: unknown[] }) => {
  process.send!({ id, result: await calls[call]!(...args) });
});
process.on('disconnect', () => {
  house.close();
  process.exit();
});
process.send!({ id: 0, result: house.port });
