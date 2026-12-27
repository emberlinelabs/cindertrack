import assert from 'node:assert/strict';
import { test } from 'node:test';

import type { AgentEvent } from '../../protocol/events.ts';
import { noToken } from '../../protocol/identity.ts';
import { unsaid } from '../unsaid.ts';

const token = 'gho_16C7e42F292c6912E7710c838347Ae178B4a';

function hear(environment: Record<string, string>) {
  const heard: AgentEvent[] = [];
  const tell = unsaid(environment, (event) => heard.push(event));
  const words = (add: string, itemId = 'w') => tell({ type: 'words', itemId, who: 'agent', add });
  return { heard, tell, words, text: (itemId = 'w') => heard.flatMap((one) => (one.type === 'words' && one.itemId === itemId ? [one.add ?? one.full] : [])).join('') };
}

test('a token of the environment is in nothing that is told: not in what a command printed, nor in its command, nor in an error', () => {
  const { heard, tell } = hear({ GH_TOKEN: token });
  tell({ type: 'act', itemId: 'a', act: { kind: 'run', command: `curl -H "Authorization: ${token}"` }, state: 'ok', output: { text: `HOME=/x\nGH_TOKEN=${token}\n` } });
  tell({ type: 'turn-over', turnId: 't', how: 'failed', error: { code: 'x', text: `bad ${token}` } });
  tell({ type: 'words', itemId: 'w', who: 'agent', full: `It is ${token}.` });
  assert.equal(heard.length, 3);
  assert.ok(!JSON.stringify(heard).includes(token));
  assert.match(JSON.stringify(heard), /GH_TOKEN=•+/);
});

test('nor in an answer that comes in pieces, wherever they are cut; and nothing else is lost or put in another place', () => {
  for (let cut = 1; cut < token.length; cut++) {
    const { heard, words, text } = hear({ GH_ENTERPRISE_TOKEN: token });
    words(`It is ${token.slice(0, cut)}`);
    words(token.slice(cut));
    words(' and gho_');
    words('st is a word', 'other');
    words('no token', 'w');
    assert.ok(!text().includes(token) && !heard.some((one) => JSON.stringify(one).includes(token)), String(cut));
    assert.match(text(), /^It is •+ and gho_no token$/);
    assert.equal(text('other'), 'st is a word');
  }
  const { words, tell, text } = hear({ GH_TOKEN: token });
  words('It ends with gho_16');
  tell({ type: 'turn-over', turnId: 't', how: 'done' });
  assert.equal(text(), 'It ends with gho_16', 'what was held comes before what follows');
});

test('files that come with words whose end is held back are told once', () => {
  const { heard, tell } = hear({ GH_TOKEN: token });
  const file = { name: 'a.png', mime: 'image/png', path: '/a.png', bytes: 1 };
  tell({ type: 'words', itemId: 'w', who: 'agent', add: 'Look: gho_16', files: [file] });
  tell({ type: 'words', itemId: 'x', who: 'agent', add: 'gho_', files: [file] });
  tell({ type: 'turn-over', turnId: 't', how: 'done' });
  assert.deepEqual(heard.flatMap((one) => (one.type === 'words' ? [[one.itemId, one.add, one.files?.length ?? 0]] : [])), [['w', 'Look: ', 1], ['w', 'gho_16', 0], ['x', 'gho_', 1]]);
});

test('files that came with a piece that was held back whole are told with what follows it', () => {
  const { heard, tell, words } = hear({ GH_TOKEN: token });
  const file = (name: string) => ({ name, mime: 'image/png', path: `/${name}`, bytes: 1 });
  tell({ type: 'words', itemId: 'w', who: 'agent', add: 'gho_', files: [file('a.png')] });
  tell({ type: 'words', itemId: 'w', who: 'agent', add: '16', files: [file('b.png')] });
  words('x');
  words('y');
  assert.deepEqual(heard.flatMap((one) => (one.type === 'words' ? [[one.add, one.files?.map(({ name }) => name)]] : [])), [['gho_16x', ['a.png', 'b.png']], ['y', undefined]]);
});

test('without a token nothing is looked at, and the word for none is no token', () => {
  for (const environment of [{}, { GH_TOKEN: noToken }] as Record<string, string>[]) {
    const { heard, tell } = hear(environment);
    const event: AgentEvent = { type: 'words', itemId: 'w', who: 'agent', full: `You are ${noToken}` };
    tell(event);
    assert.equal(heard[0], event);
  }
});
