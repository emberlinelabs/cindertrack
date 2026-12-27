import assert from 'node:assert/strict';
import { test } from 'node:test';

import { asMessage, createStage, mostASecond, type Numbered } from '../frames.ts';

const picture = (name: string) => ({ data: Buffer.from(name), width: 1, height: 1 });
const names = (frames: Numbered[]) => frames.map(({ data }) => data.toString());

test('each takes pictures at their own pace, and the last one always arrives', (t) => {
  let now = 0;
  t.mock.method(performance, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const pass = (ms: number) => {
    now += ms;
    t.mock.timers.tick(ms);
  };
  let taken = 0;
  const stage = createStage(() => void taken++);
  const quick: Numbered[] = [];
  const slow: Numbered[] = [];
  const quickEye = stage.look((frame) => void quick.push(frame));
  const slowEye = stage.look((frame) => void slow.push(frame));
  // A second of 60 pictures.
  for (let n = 1; n <= 60; n++) {
    stage.show(picture(`${n}`));
    quickEye.got();
    pass(1000 / 60);
  }
  assert.ok(quick.length <= mostASecond + 1, `${quick.length} pictures in a second`);
  assert.ok(quick.length >= mostASecond - 3, `${quick.length} pictures in a second`);
  quickEye.got();
  pass(100);
  assert.equal(names(quick).at(-1), '60');
  assert.deepEqual(names(slow), ['1'], 'who has not shown the last one gets no more');
  slowEye.got();
  assert.deepEqual(names(slow), ['1', '60']);
  assert.equal(taken, quick.length + slow.length);

  slowEye.leave();
  quickEye.got();
  quickEye.leave();
  stage.show(picture('late'));
  pass(1000);
  assert.equal(names(quick).at(-1), '60');
  assert.equal(stage.size, 0);
});

test('a picture and its words come in one message', () => {
  const message = asMessage({ ...picture('jpeg'), n: 7 });
  const length = message.readUInt32BE(0);
  assert.deepEqual(JSON.parse(message.subarray(4, 4 + length).toString()), { width: 1, height: 1, n: 7 });
  assert.equal(message.subarray(4 + length).toString(), 'jpeg');
});
