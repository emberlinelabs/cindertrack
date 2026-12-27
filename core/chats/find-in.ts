import { setImmediate as breathe } from 'node:timers/promises';

import type { Act } from '../../protocol/events.ts';
import type { Item } from '../../protocol/items.ts';
import { placesOf, plainOf } from '../../protocol/plain.ts';
import type { FoundInChat } from '../../protocol/talk.ts';
import type { Route } from '../http.ts';
import { Refusal } from '../refusal.ts';
import type { Store } from '../store/open.ts';

const most = 2000;
const atOnce = 200;

/** Markdown as it is read: without the signs for bold and code, and a link by its words. */
const asRead = (text: string) => text.replaceAll(/!?\[([^\]\n]*)\]\([^)\n]*\)/g, '$1').replaceAll(/\*\*|__|`/g, '');

function wordsOfAct(act: Act): (string | undefined)[] {
  switch (act.kind) {
    case 'run':
      return [act.note, act.command];
    case 'read':
      return [act.path];
    case 'change':
      return act.files.flatMap(({ path, diff }) => [path, diff]);
    case 'search':
      return [act.query, act.where];
    case 'fetch':
      return [act.address];
    case 'helper':
      return [act.title, act.wish];
    case 'plan':
      return act.steps.map(({ text }) => text);
    case 'other':
      return [act.name, typeof act.input === 'string' ? act.input : JSON.stringify(act.input)];
  }
}

/** What a person can read of a row, or null for one that says nothing. */
function textOf(item: Item): { kind: FoundInChat['hits'][number]['kind']; text: string } | null {
  switch (item.kind) {
    case 'words':
      return { kind: 'words', text: item.body.who === 'agent' ? asRead(item.body.text) : item.body.text };
    case 'thought':
      return { kind: 'thought', text: asRead(item.body.text) };
    case 'act':
      return { kind: 'act', text: [...wordsOfAct(item.body.act), item.body.output?.text].filter(Boolean).join('\n') };
    case 'ask': {
      const { ask } = item.body;
      return { kind: 'ask', text: ask.kind === 'question' ? ask.questions.map(({ text }) => text).join('\n') : ask.kind === 'permission' ? '' : ask.text };
    }
    case 'said':
      return { kind: 'said', text: item.body.text };
    default:
      return null;
  }
}

export function findInRoutes(store: Pick<Store, 'chats' | 'rowsAfter'>): Route[] {
  return [
    {
      method: 'GET',
      path: '/api/chats/:id/find',
      for: 'device',
      async run({ params, query, gone }) {
        const chatId = params.id!;
        if (!store.chats.get(chatId)) throw new Refusal(404, 'not-found', 'There is no such chat.');
        const words = (query.get('words') ?? '').slice(0, 200);
        const found: FoundInChat = { hits: [], more: false };
        if (plainOf(words.trim()).text === '') return { body: found };
        for (let after = 0; ; ) {
          const rows = store.rowsAfter(chatId, after, atOnce);
          for (const row of rows) {
            const said = textOf(row);
            const count = said ? placesOf(words, said.text).length : 0;
            if (count > 0) found.hits.push({ itemId: row.itemId, firstSeq: row.firstSeq, kind: said!.kind, count });
          }
          found.more = found.hits.length > most;
          if (found.more || rows.length < atOnce || gone.aborted) break;
          after = rows.at(-1)!.firstSeq;
          // A long chat takes a while, and everybody else is waiting.
          await breathe();
        }
        return { body: { ...found, hits: found.hits.slice(0, most) } };
      },
    },
  ];
}
