import assert from 'node:assert/strict';
import { test } from 'node:test';
import { visible } from '../visible.ts';

test('a command shows each sign that hides, turns the direction or acts in a terminal', () => {
  assert.equal(visible('rm -rf ~/work #\rls -la'), 'rm -rf ~/work #␍ls -la');
  assert.equal(visible('ls\b\b\u001b[2K\u009d52;x\u007f'), 'ls␈␈␛[2K⟨009D⟩52;x␡');
  assert.equal(visible('cat a\u202etxt.sh\u200b\u2066\u2028\ufeff\u{e0041}'), 'cat a⟨202E⟩txt.sh⟨200B⟩⟨2066⟩⟨2028⟩⟨FEFF⟩⟨E0041⟩');
  assert.equal(visible('rm\u200d -r\ufe0f'), 'rm⟨200D⟩ -r⟨FE0F⟩');
});

test('lines and tabs stay in a command, and nothing of them in a name', () => {
  assert.equal(visible('one\r\n\ttwo\n'), 'one\n\ttwo\n');
  assert.equal(visible('a\nb\tc\r', true), 'a␊b␉c␍');
});

test('letters and emoji that need such a sign keep it', () => {
  for (const kept of ['café', 'café'.normalize('NFD'), '👩\u200d💻 ❤\ufe0f 1\ufe0f\u20e3', 'नमस्ते', 'می\u200cخواهم', 'שלום']) assert.equal(visible(kept), kept);
});
