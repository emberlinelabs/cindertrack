import { expect, test } from 'vitest';
import { TakenOutSchema } from '../../../protocol/talk.ts';
import { asOpenCode, fromOpenCode } from '../open-code-file.ts';
import { writer } from './rows.ts';

const options = { model: null, effort: null, permission: 'ask', fast: false } as const;
const chat = { id: 'c', title: 'Cart', folder: '/p', createdAt: 1, changedAt: 2 };

test('a chat goes out in the form of OpenCode and comes back with all that was said and done', () => {
  const it = writer();
  it.turn();
  it.asks('Look at this', { files: [{ path: '/f/a.png', name: 'a.png', mime: 'image/png', bytes: 3 }] });
  it.thinks('hm');
  it.does({ kind: 'run', command: 'npm test' }, 'ok', { text: '3 passed' });
  it.does({ kind: 'change', files: [{ path: '/p/a.ts', how: 'edit', diff: '@@ -1 +1 @@\n-a\n+b' }] });
  it.does({ kind: 'other', name: 'shot', input: { of: 'page' } }, 'failed', { text: 'no page' });
  it.says('Done');
  it.turn({ how: 'stopped' });
  it.asks('More');
  const file = JSON.parse(asOpenCode(chat, it.rows, new Map([['/f/a.png', { address: 'data:image/png;base64,AAAA' }]])));
  expect(file.info).toMatchObject({ title: 'Cart', location: { directory: '/p' } });
  expect(file.messages.map(({ type }: { type: string }) => type)).toEqual(['user', 'assistant', 'idle', 'user', 'idle']);

  const taken = TakenOutSchema.parse(fromOpenCode(file, 'scripted', options));
  expect(taken.title).toBe('Cart');
  expect(taken.files).toMatchObject([{ name: 'a.png', mime: 'image/png', data: 'AAAA' }]);
  const said = taken.items.map(({ kind, body }) => (kind === 'words' ? `${body.who}: ${body.text}` : kind === 'act' ? body.act.kind : kind === 'turn' ? body.how : kind));
  expect(said).toEqual(['person: Look at this', 'done', 'thought', 'run', 'change', 'other', 'agent: Done', 'person: More', 'stopped']);
  expect(new Set(taken.items.map(({ itemId }) => itemId)).size).toBe(taken.items.length);
});

test('what is no session of OpenCode is none', () => {
  for (const other of [null, [], {}, { info: {}, messages: [{}] }, { format: 'cindertrack-chat' }]) expect(fromOpenCode(other, 'scripted', options)).toBeNull();
});
