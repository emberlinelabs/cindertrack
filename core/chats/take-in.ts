import { looseProject } from '../../protocol/ids.ts';
import type { Item } from '../../protocol/items.ts';
import { TakenOutSchema } from '../../protocol/talk.ts';
import { Refused } from '../goals/states.ts';
import { check, type Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Accounts } from '../accounts.ts';
import type { Store } from '../store/open.ts';
import type { Chats } from './chats.ts';
import { checkId, privateFolder, type Files } from './files.ts';

const most = 192 * 1024 * 1024;

/** Whatever was still going on when the chat was taken out has no end here. */
function settled(item: Item, at: number): Item {
  if (item.kind === 'turn' && item.body.how === 'running') return { ...item, body: { ...item.body, how: 'lost', endedAt: at } };
  if (item.kind === 'act') {
    const { whole: _, ...output } = item.body.output ?? {};
    // The whole of a long output stayed on the other computer.
    return { ...item, body: { ...item.body, ...(item.body.output && { output }), ...(item.body.state === 'running' && { state: 'lost', endedAt: at }) } };
  }
  if (item.kind === 'ask' && item.body.state === 'open') return { ...item, body: { ...item.body, state: 'gone' } };
  return item;
}

/** Reads a chat in that was taken out as a file, here or on another computer. It becomes a new chat of the project. */
export function takeInRoutes(parts: { store: Store; files: Files; say: Chats['say']; now(): number; /** With which account a new chat begins, where there are several. */ accounts?: Pick<Accounts, 'settled'> }): Route[] {
  const { store, files, say, now, accounts } = parts;
  return [
    {
      method: 'POST',
      path: '/api/projects/:id/take-in',
      for: 'device',
      takes: most,
      run({ params, query, body }) {
        const taken = check(TakenOutSchema, body);
        const project = store.projects.list().find(({ id }) => id === params.id);
        if (!project) throw new Refusal(404, 'not-found', 'There is no such project.');
        const chatId = query.get('chat') ?? '';
        try {
          checkId(chatId);
          // Sent twice, because the first answer was lost.
          if (store.chats.get(chatId)) return { body: { chatId } };
          const ids = new Set(taken.items.map(({ itemId }) => itemId));
          if (ids.size < taken.items.length) throw new Refusal(400, 'bad-request', 'Two rows of this file have the same id.');
          const here = new Map(taken.files.map(({ path, name, mime, data }) => [path, files.keep(chatId, { name, mime }, Buffer.from(data, 'base64')).path]));
          // A path stands in fields and in the words of an answer. Quoted as in JSON it is found in both, and nothing else is.
          let rows = JSON.stringify(taken.items.map((item) => settled(item, taken.at)));
          for (const [from, to] of [...here].sort(([a], [b]) => b.length - a.length)) rows = rows.replaceAll(JSON.stringify(from).slice(1, -1), JSON.stringify(to).slice(1, -1));
          const folder = project.id === looseProject ? privateFolder(project.path, chatId) : project.path;
          // A file from elsewhere does not say what may be done here without asking.
          const wished = { ...taken.options, account: undefined, ...(!['read', 'plan'].includes(taken.options.permission) && { permission: 'ask' as const }) };
          const options = accounts?.settled(taken.adapter, project.id, wished) ?? wished;
          store.inOne(() => {
            store.chats.add({ id: chatId, projectId: project.id, title: taken.title.trim().slice(0, 200) || 'Chat', adapter: taken.adapter, options, folder, createdAt: now() });
            store.putRows(chatId, JSON.parse(rows) as Item[]);
            if (taken.items.length > 0) say(chatId, 'info', (say) => say('chat.beginsAnew'));
          });
          return { body: { chatId } };
        } catch (error) {
          throw error instanceof Refused ? new Refusal(400, error.code, error.message) : error;
        }
      },
    },
  ];
}
