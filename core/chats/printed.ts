import type { Behind } from '../../protocol/talk.ts';
import type { Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';
import { testsOver } from './tests-over.ts';

/** What a command that runs behind the turn prints, for whoever has it open just now. */
export function printedRoutes({ store, printed: look }: { store: Pick<Store, 'chats' | 'rowsOf'>; printed: Chats['printed'] }): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/chats/:id/background/:background',
      for: 'device',
      async run({ params, query }) {
        const chatId = params.id!;
        const chat = store.chats.get(chatId);
        const item = chat?.background.find(({ id, kind }) => id === params.background && kind === 'command');
        if (!chat || !item) throw new Refusal(404, 'not-found', 'This does not run any more.');
        const [row] = item.itemId ? store.rowsOf(chatId, [item.itemId]) : [];
        const its = row?.kind === 'act' && row.body.act.kind === 'run' ? row.body : undefined;
        const { command, folder } = its?.act.kind === 'run' ? its.act : { command: item.title };
        // Not every agent tells, nor does a runner from before: then its row has as much as is known.
        const printed = (await look(chatId, item.id, { command, folder: folder ?? chat.folder, since: item.since })) ?? { text: its?.output?.text ?? '', untold: true };
        const over = item.runsTests && testsOver(printed.text);
        return { body: { command, ...printed, ...(query.has('brief') && { text: '' }), ...(over !== undefined && { testsOver: over }) } satisfies Behind };
      },
    },
  ];
}
