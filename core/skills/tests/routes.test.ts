import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import { SettingsSchema, SkillWordsSchema } from '../../../protocol/services.ts';
import { openHouse, until, type House } from '../../tests/house.ts';

let house: House;
let token: string;
before(async () => {
  house = await openHouse();
  ({ token } = await house.pair());
});
after(() => house.close());

const where = '/api/settings/skills/read-again';
const read = async () => SkillWordsSchema.parse((await house.ask(where, { token })).body);
const write = (body: object) => house.ask(where, { method: 'POST', token, body });
const inSettings = async () => SettingsSchema.parse((await house.ask('/api/settings', { token })).body).skills.find(({ id }) => id === 'read-again')!;

test('a person changes the words of a skill: the settings say so, count its tokens anew, and other windows hear of it', async () => {
  house.addChat('c');
  const page = house.connect(token, 'c');
  await until(() => page.chats.has('c'));
  const [first, before] = [await read(), await inSettings()];
  assert.deepEqual([first.edited, before.edited], [false, false]);
  const { status, body } = await write({ version: first.version, text: 'Read it twice.' });
  assert.deepEqual([status, body.text, body.edited], [200, 'Read it twice.', true]);
  await until(() => page.of('changed').some(({ topics }) => topics.includes('settings')));
  const now = await inSettings();
  assert.equal(now.edited, true);
  assert.ok(now.tokens < before.tokens);

  assert.equal((await write({ version: first.version, text: 'Late.' })).body.error.code, 'changed');
  await write({ version: body.version, text: null });
  assert.deepEqual([await read(), await inSettings()], [first, before]);
  page.socket.close();
});

test('only a skill of ours is read or written here, and only by who is signed in', async () => {
  const { version } = await read();
  for (const id of ['draw', 'nobody', '..%2F..%2Fdoor']) {
    assert.equal((await house.ask(`/api/settings/skills/${id}`, { token })).status, 400, id);
    assert.equal((await house.ask(`/api/settings/skills/${id}`, { method: 'POST', token, body: { version, text: 'x' } })).status, 400, id);
  }
  assert.equal((await house.ask(where, {})).status, 401);
  assert.equal((await write({ version })).status, 400);
});

test('a long text is taken too', async () => {
  const long = 'Read it twice. '.repeat(8000).trim();
  const { body } = await write({ version: (await read()).version, text: long });
  assert.equal(body.text, long);
  await write({ version: body.version, text: null });
});
