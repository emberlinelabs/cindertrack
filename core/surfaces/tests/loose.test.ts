import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, before, test } from 'node:test';

import { openHouse, type House } from '../../tests/house.ts';

let house: House;
let token: string;
before(async () => {
  house = await openHouse();
  ({ token } = await house.pair());
});
after(() => house.close());

const make = async (html: string, by = token) => ((await house.ask('/api/loose-pages', { method: 'POST', token: by, body: { html } })).body as { address: string }).address;
const framed = { 'sec-fetch-dest': 'iframe' };

test('a page out of an answer is given into a closed frame, to the device that asked and to nobody else', async () => {
  const address = await make('<!doctype html><h1>Hi</h1><script>1</script>');
  const shown = await house.ask(address, { token, headers: framed });
  assert.equal(shown.status, 200);
  const policy = String(shown.headers['content-security-policy']);
  assert.match(policy, /sandbox allow-scripts;/);
  assert.match(policy, /default-src 'none'/);
  assert.equal((await house.ask(address, { token })).status, 403, 'not in a window of its own');
  const other = await house.pair();
  assert.equal((await house.ask(address, { token: other.token, headers: framed })).status, 404);
  assert.equal((await house.ask('/api/loose-pages', { method: 'POST', token, body: { html: '' } })).status, 400);
});

test('only the last ones of a device are kept', async () => {
  const first = await make('<p>first</p>');
  const more = [];
  for (let n = 0; n < 12; n++) more.push(await make(`<p>${n}</p>`));
  assert.equal((await house.ask(first, { token, headers: framed })).status, 404);
  assert.equal((await house.ask(more[0]!, { token, headers: framed })).status, 200);
});

test('the frame of a page in a browser gets it with the cookie and a ticket, and not with the cookie alone', async () => {
  const { cookie, key } = await house.page();
  const headers = { cookie, ...framed };
  const { body } = await house.ask('/api/loose-pages', { method: 'POST', headers: { cookie, 'x-cindertrack-proof': await house.proof(key) }, body: { html: '<p>Hello</p>' } });
  const { address } = body as { address: string };
  const day = Math.floor(Date.now() / 86_400_000);
  const ticket = createHmac('sha256', key).update(`file ${day} ${address}`).digest('hex').slice(0, 32);
  assert.deepEqual([(await house.ask(address, { headers })).status, (await house.ask(`${address}?ticket=${day}.${ticket}`, { headers })).status], [401, 200]);
});
