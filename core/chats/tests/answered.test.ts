import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';

import type { AgentEvent } from '../../../protocol/events.ts';
import { replyIn, replyTo, withReply } from '../../../protocol/reply.ts';
import { began, freshStore, options, over, says, tell } from '../../store/tests/help.ts';
import { goalIn } from '../act.ts';
import { answeredOn } from '../answered.ts';
import { filesIn } from '../files.ts';
import { putInPlace } from '../other-agent.ts';
import { queueOn } from '../queue.ts';

const folded = (itemId: string): AgentEvent => ({ type: 'folded', itemId, reason: 'full' });
const person = (id: string, text = id): AgentEvent => ({ type: 'words', itemId: id, who: 'person', full: text });

/** A chat whose agent has said `answer` in two rows, and what it is given for a reply to that. */
function world(t: TestContext, answer = 'All of it is mended.') {
  const store = freshStore(t);
  const root = mkdtempSync(path.join(tmpdir(), 'cindertrack-answered-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  store.chats.change('c', { agentSession: 's' });
  store.chats.add({ id: 'cccccccccccc', projectId: 'p', title: 'c', adapter: 'scripted', options, folder: '/w', createdAt: 1 });
  const fill = answeredOn({ store, files: { keep: (_, ...what) => filesIn(root).keep('cccccccccccc', ...what) } });
  const queue = queueOn({ store, now: () => 1, language: () => 'en', fill });
  tell(store, began('t1'), person('q', 'Mend it'), says('a1', answer), says('a2', 'Anything else?'), over('t1'));
  const given = (id: string, text: string) => {
    queue.send('c', { id, text, files: [] });
    queue.advance('c');
    const { command } = store.outbox.toTell('c').at(-1)!;
    assert.ok(command.type === 'send' && command.message.id === id);
    return command.message;
  };
  return { store, queue, given };
}
const toAnswer = (words: string, answer = 'All of it is mended.') => withReply(replyTo('a1', 'agent', `${answer}\n\nAnything else?`), words);

test('an agent that still has what is answered gets one line of it', (t) => {
  const { given } = world(t);
  assert.deepEqual(given('m', toAnswer('Yes')), { id: 'm', text: toAnswer('Yes'), files: [] });
});

test('one whose context was compacted while the reply waited gets all of the answer', (t) => {
  const { store, queue, given } = world(t);
  tell(store, began('t2'), person('b'));
  queue.send('c', { id: 'm', text: toAnswer('Yes'), files: [] });
  tell(store, folded('f'), over('t2'));
  queue.advance('c');
  const { command } = store.outbox.toTell('c')[0]!;
  const text = command.type === 'send' ? command.message.text : '';
  assert.deepEqual([text.endsWith('\n<earlier_message>\nAll of it is mended.\n\nAnything else?\n</earlier_message>'), replyIn(text)?.words], [true, 'Yes']);
});

test('a long answer goes along as a file, the same one each time', (t) => {
  const answer = 'A long answer. '.repeat(500).trim();
  const { store, given } = world(t, answer);
  tell(store, folded('f'));
  const first = given('m', toAnswer('Yes', answer));
  assert.equal(readFileSync(first.files[0]!.path, 'utf8'), `${answer}\n\nAnything else?`);
  assert.ok(first.text.length < 400 && first.text.includes(first.files[0]!.name));
  store.outbox.giveBack('c');
  store.outbox.takeBack('c', 'm');
  assert.deepEqual(given('m', toAnswer('Yes', answer)).files, first.files);
});

test('another agent, and one that begins anew, never had it', (t) => {
  const { store, given } = world(t);
  tell(store, { type: 'said', itemId: 'came', level: 'info', text: 'Another agent' });
  store.inOne(() => putInPlace(store, store.chats.get('c')!, { adapter: 'other', options }, 'came'));
  store.chats.change('c', { agentSession: 'its' });
  assert.match(given('m', toAnswer('Yes')).text, /<earlier_message>/);
});

test('words of the person are named as theirs, and without what they answered themselves', (t) => {
  const { store, given } = world(t);
  tell(store, began('t2'), person('b', toAnswer('And the tests?')), over('t2'), folded('f'));
  const { text } = given('m', withReply(replyTo('b', 'person', 'And the tests?'), 'Now'));
  assert.match(text, /^\[Replying to my message .*\n\nNow\n\n<earlier_message>\nAnd the tests\?\n<\/earlier_message>$/);
});

test('what is not in the chat any more adds nothing, and a goal has the words alone', (t) => {
  const { given } = world(t);
  const gone = withReply(replyTo('gone', 'agent', 'Gone'), 'Yes');
  assert.equal(given('m', gone).text, gone);
  assert.deepEqual(goalIn({ text: toAnswer('Do it'), files: [] }), { title: 'Do it', wish: 'Do it' });
});
