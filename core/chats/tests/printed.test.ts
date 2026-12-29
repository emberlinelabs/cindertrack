import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import type { Printed, Run } from '../../../protocol/commands.ts';
import { openHouse, type House } from '../../tests/house.ts';
import { printedRoutes } from '../printed.ts';

const chat = 'aaaaaaaaaaa1';
let house: House;
let token: string;
let said: Printed | null = null;
const asked: [string, string, Run][] = [];
before(async () => {
  const printed = async (...given: [string, string, Run]) => (asked.push(given), said);
  house = await openHouse({ more: (store) => ({ routes: printedRoutes({ store, printed }) }) });
  ({ token } = await house.pair());
  house.addChat(chat);
  const act = (itemId: string, command: string) => ({ type: 'act', itemId, act: { kind: 'run', command }, state: 'running', output: { text: 'begun' } }) as const;
  const one = (id: string, title: string) => ({ id, kind: 'command', title, since: 5, canStop: true, itemId: id }) as const;
  house.tell(chat, { type: 'turn-began', turnId: 't' }, act('b1', 'npm test > x.log'), act('b2', 'npm run dev'), { type: 'background', items: [one('b1', 'Run the tests'), one('b2', 'npm run dev')] });
});
after(() => house.close());
const ask = (id: string) => house.ask(`/api/chats/${chat}/background/${id}`, { token });

test('whoever opens a command in the background sees its line and what it prints', async () => {
  said = { text: 'ok 1\n', file: '/p/x.log' };
  assert.deepEqual((await ask('b1')).body, { command: 'npm test > x.log', text: 'ok 1\n', file: '/p/x.log' });
  assert.deepEqual([asked.at(-1)![1], asked.at(-1)![2].command, asked.at(-1)![2].since], ['b1', 'npm test > x.log', 5]);
});

test('of a command that runs tests one hears how much of them is over, also without its words', async () => {
  said = { text: '✔ a boat leaves\n[3/4]\n', file: '/p/x.log' };
  assert.equal((await ask('b1')).body.testsOver, 0.75);
  assert.deepEqual((await ask('b1?brief=1')).body, { command: 'npm test > x.log', text: '', file: '/p/x.log', testsOver: 0.75 });
  assert.equal('testsOver' in (await ask('b2')).body, false);
});

test('of an agent that does not tell, what its row has is shown', async () => {
  said = null;
  assert.deepEqual((await ask('b2')).body, { command: 'npm run dev', text: 'begun', untold: true });
});

test('one that has ended, or never was, is gone', async () => {
  assert.equal((await ask('b9')).status, 404);
  assert.equal((await house.ask('/api/chats/aaaaaaaaaaa9/background/b1', { token })).status, 404);
});

test('the line of a chat has the command where its name is words, and only there', () => {
  assert.deepEqual(house.store.chats.get(chat)!.background.map(({ command, runsTests }) => [command, runsTests]), [['npm test > x.log', true], [undefined, undefined]]);
});
