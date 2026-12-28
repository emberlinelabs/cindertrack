import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

import { replyIn, replyTo, reworded, withAnswered, withReply, wordsOf } from '../reply.ts';

const long = `Done: "Quote" goes on\n\nin the box. ${'It is a long answer. '.repeat(400)}Shall I "build" it (now)?`;

test('a reply costs one line, however long what it answers is, and is read out of the message again', () => {
  for (const [who, text] of [['agent', long], ['agent', 'Yes.'], ['person', 'Why?\nAnd how'], ['agent', '好'.repeat(5000)], ['agent', '🔥'.repeat(99)]] as const) {
    const reply = replyTo('msg_1:0', who, text);
    const message = withReply(reply, '> a quote\n\nDo it\n\nnow');
    assert.ok(message.length < 300, String(message.length));
    assert.ok(message.isWellFormed());
    assert.deepEqual(replyIn(message), { reply, words: '> a quote\n\nDo it\n\nnow', isWhole: false });
  }
  const { begins, ends } = replyTo('a', 'agent', long);
  assert.deepEqual([begins.startsWith('Done: "Quote" goes on in the box.'), ends?.endsWith('Shall I "build" it (now)?')], [true, true]);
});

test('what goes along for an agent that has forgotten it is no part of the words', () => {
  const reply = replyTo('a', 'agent', long);
  for (const whole of [{ text: long }, { file: 'Done [1].md' }]) {
    const message = withAnswered(reply, 'Do it', whole);
    assert.deepEqual(replyIn(message), { reply, words: 'Do it', isWhole: true });
    assert.equal(reworded(message, 'Do not'), withReply(reply, 'Do not'));
  }
});

test('other words stay as they are', () => {
  for (const text of ['', 'Do it', '[Replying to you] soon', '> Replying']) assert.deepEqual([replyIn(text), wordsOf(text), reworded(text, 'x')], [null, text, 'x']);
});

test('`ct` reads the same examples (`tui/src/reply.rs`)', () => {
  const all: { goes: 'alone' | 'whole' | 'file'; itemId: string; who: 'agent' | 'person'; text: string; words: string; message: string }[] = JSON.parse(readFileSync(new URL('replies.json', import.meta.url), 'utf8'));
  for (const { goes, itemId, who, text, words, message } of all) {
    const reply = replyTo(itemId, who, text);
    assert.equal(message, goes === 'alone' ? withReply(reply, words) : withAnswered(reply, words, goes === 'whole' ? { text } : { file: 'Done (1).md' }));
    assert.deepEqual(replyIn(message), { reply, words, isWhole: goes !== 'alone' });
  }
});
