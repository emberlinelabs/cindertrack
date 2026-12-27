import assert from 'node:assert/strict';
import { test } from 'node:test';

import { RoomSchema } from '../../protocol/more-settings.ts';
import { roomOn } from '../room.ts';
import { openStore } from '../store/open.ts';

const hour = 60 * 60_000;

test('little room is said once a day at most, that schedules wait all the same, and neither once there is room', () => {
  const store = openStore('');
  let [free, at, busy, heard]: [number | null, number, number, number] = [60e9, 0, 0, 0];
  const room = roomOn({ store: { ...store, chats: { ...store.chats, busy: () => Array(busy) as never } }, home: '/', now: () => at, news: (...topics) => void (heard += Number(topics.includes('room'))), freeNow: () => free });
  const run = (method: string) => RoomSchema.parse((room.routes.find((one) => one.method === method)!.run({} as never, {} as never) as { body: unknown }).body).low;
  const now = () => run('GET');
  assert.equal(now(), null);

  // Seven at work may take seven more, and two are to be left.
  free = 8.5e9;
  assert.equal(now(), null);
  busy = 7;
  assert.deepEqual(now(), { free: 8.5e9, waits: false });
  busy = 0;
  free = 4.96e9;
  assert.deepEqual(now(), { free: 4.9e9, waits: false });
  room.look();
  room.look();
  assert.equal(heard, 1, 'the same is told once');

  assert.equal(run('POST'), null);
  assert.equal(heard, 2);
  at += 23 * hour;
  assert.equal(now(), null);
  assert.equal(room.isTight(), false);
  free = 0.7e9;
  assert.deepEqual([now(), room.isTight()], [{ free: 0.7e9, waits: true }, true]);
  assert.equal(run('POST'), null);
  at += 25 * hour;
  assert.deepEqual(now(), { free: 0.7e9, waits: true });
  free = 60e9;
  assert.deepEqual([now(), room.isTight()], [null, false]);
  free = null;
  assert.deepEqual([now(), room.isTight()], [null, false], 'a disk that does not say is no full one');
  room.close();
  store.close();
});
