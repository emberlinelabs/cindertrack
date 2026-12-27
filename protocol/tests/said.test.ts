import assert from 'node:assert/strict';
import { test } from 'node:test';
import { saidIn } from '../said.ts';
import { readerOf } from '../words.ts';

const english = {
  agent: { gone: 'The folder {folder} is gone.', closed: '{label} is closed', unsent: '{why}. Nothing was sent.', asks: '"{text}" is no number: 1 + 1?' },
  many: { one: 'At most {count} files.', other: 'At most {count} files.' },
};
const vietnamese = {
  agent: { gone: 'Thư mục {folder} không còn.', closed: '{label} đã đóng', unsent: '{why}. Chưa gửi gì.', asks: '"{text}" không phải số: 1 + 1?' },
  many: { other: 'Nhiều nhất {count} file.' },
};
const said = saidIn(english, readerOf<string>('vi', vietnamese, english));

test('a sentence of the code comes in the language of the person, with what stood in it', () => {
  assert.equal(said('The folder /tmp/a.b (c) is gone.'), 'Thư mục /tmp/a.b (c) không còn.');
  assert.equal(said('The folder /tmp/x is gone'), 'Thư mục /tmp/x không còn.', 'its full stop was cut off');
  assert.equal(said('"a\nb" is no number: 1 + 1?'), '"a\nb" không phải số: 1 + 1?');
  assert.equal(said('At most 5 files.'), 'Nhiều nhất 5 file.');
});

test('a reason within a reason is said too, and the sentence with the most words wins', () => {
  assert.equal(said('Codex is closed. Nothing was sent.'), 'Codex đã đóng. Chưa gửi gì.');
});

test('what is not ours stays as it is', () => {
  for (const text of ['error TS2345: no', '', 'The folder']) assert.equal(said(text), text);
});
