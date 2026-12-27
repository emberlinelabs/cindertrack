import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';

import type { RunnerCommand } from '../../../protocol/commands.ts';
import type { AgentEvent, Answer, Ask } from '../../../protocol/events.ts';
import { openStore, type Store } from '../../store/open.ts';
import { addChat, began, freshFile, freshStore, rows, tell } from '../../store/tests/help.ts';
import { questionsOn } from '../questions.ts';

const permission: Ask = {
  kind: 'permission', act: { kind: 'run', command: 'rm x' }, fields: [],
  choices: [{ id: 'yes', allows: true, lasts: 'once' }, { id: 'no', allows: false, lasts: 'once' }],
};
const question: Ask = {
  kind: 'question',
  questions: [{ id: 'q', text: 'Which?', options: [{ id: 'o1', label: 'Red' }, { id: 'o2', label: 'Blue' }], many: false, free: true }],
};
const secret: Ask = { kind: 'question', questions: [{ id: 'token', text: 'Your token?', options: [], many: false, free: true, secret: true }] };
const yes: Answer = { kind: 'choice', choiceId: 'yes' };
const token = (text: string): Answer => ({ kind: 'replies', replies: { token: { options: [], text } } });

/** `deliveries` are the secrets on their way: the test says what becomes of each. */
function over(store: Store) {
  const deliveries: { key: string; command: RunnerCommand; done(): void; fail(error: unknown): void }[] = [];
  const deliver = (_: string, key: string, command: RunnerCommand) => new Promise<void>((done, fail) => void deliveries.push({ key, command, done, fail }));
  return { questions: questionsOn({ store, now: () => 5000, language: () => 'en', deliver, asOnce: (_, answer) => answer }), deliveries };
}
function world(t: TestContext, ask: Ask = permission) {
  const store = freshStore(t);
  tell(store, began(), { type: 'ask', askId: 'a1', ask });
  return { store, ...over(store) };
}

test('an answer is on disk before the runner hears it, and lives through a restart', async (t) => {
  const file = freshFile(t);
  const store = openStore(file);
  addChat(store);
  store.beginRun('c', 'r');
  tell(store, began(), { type: 'ask', askId: 'a1', ask: permission });
  store.close();

  const second = openStore(file);
  assert.deepEqual(second.asks.listOpen().map(({ askId }) => askId), ['a1'], 'the question is there');
  await over(second).questions.answer('c', 'a1', yes, 'phone');
  second.close();

  const third = openStore(file);
  t.after(() => third.close());
  const { questions } = over(third);
  const [told] = questions.toTell('c');
  assert.deepEqual(told!.command, { type: 'answer', askId: 'a1', answer: yes });
  assert.deepEqual(questions.toTell('c'), [told], 'under the same key each time');
  tell(third, { type: 'ask-over', askId: 'a1', answer: yes });
  assert.deepEqual(questions.toTell('c'), []);
});

test('of two answers the first counts; the second hears who and what, unless it is the same press again', async (t) => {
  const { questions } = world(t);
  await questions.answer('c', 'a1', yes, 'phone');
  await questions.answer('c', 'a1', yes, 'phone');
  for (const by of ['laptop', 'phone']) {
    await assert.rejects(questions.answer('c', 'a1', { kind: 'choice', choiceId: 'no' }, by), { code: 'already-answered', text: /phone.*allowed/ });
  }
  assert.equal(questions.toTell('c').length, 1);
});

test('what a second person is told of an answer, for each kind of question', async (t) => {
  const told = async (ask: Ask, answer: Answer) => {
    const { questions } = world(t, ask);
    await questions.answer('c', 'a1', answer, 'phone');
    return questions.answer('c', 'a1', answer, 'laptop').then(() => '', (error: { text: string }) => error.text);
  };
  assert.match(await told(permission, { kind: 'choice', choiceId: 'no', note: 'not that one' }), /refused.*not that one/);
  assert.match(await told(question, { kind: 'replies', replies: { q: { options: ['o2'], text: 'dark' } } }), /Blue, dark/);
  assert.match(await told({ kind: 'plan', text: 'P' }, { kind: 'plan', agreed: true }), /agreed/);
  assert.match(await told({ kind: 'form', server: 's', text: 'F' }, { kind: 'form', sent: false }), /sent nothing/);
});

test('an answer that does not fit its question is refused, and the question stays open', async (t) => {
  const wrong: [Ask, Answer][] = [
    [permission, { kind: 'plan', agreed: true }],
    [permission, { kind: 'choice', choiceId: 'maybe' }],
    [question, { kind: 'replies', replies: { other: { options: [] } } }],
    [question, { kind: 'replies', replies: { q: { options: ['o9'] } } }],
  ];
  for (const [ask, answer] of wrong) {
    const { store, questions } = world(t, ask);
    await assert.rejects(questions.answer('c', 'a1', answer, 'phone'), { code: 'wrong-answer' });
    assert.equal(store.asks.listOpen().length, 1);
  }
});

test('nobody waits for this answer', async (t) => {
  const { store, questions } = world(t);
  await assert.rejects(questions.answer('c', 'nothing', yes, 'phone'), { code: 'ask-gone' });
  store.runGone('c', 9);
  await assert.rejects(questions.answer('c', 'a1', yes, 'phone'), { code: 'ask-gone' });
});

test('an answer the agent does not take opens the question again; one it no longer waits for is done with', async (t) => {
  const { store, questions } = world(t);
  await questions.answer('c', 'a1', yes, 'phone');
  questions.carried('c', questions.toTell('c')[0]!.key, { code: 'wrong-answer', text: 'No' });
  assert.deepEqual([questions.toTell('c'), store.asks.listOpen().length, store.chats.get('c')!.state], [[], 1, 'asking']);
  assert.deepEqual(rows(store).map((row) => (row.kind === 'ask' ? row.body.state : row.kind)), ['turn', 'open', 'said']);

  await questions.answer('c', 'a1', yes, 'phone');
  questions.carried('c', questions.toTell('c')[0]!.key, { code: 'ask-gone', text: 'Over' });
  assert.deepEqual([questions.toTell('c'), store.asks.listOpen()], [[], []]);
});

test('a secret is written down nowhere: the question is open until the agent has it, then it is only answered', async (t) => {
  for (const order of ['the event first', 'the word of the runner first']) {
    const { store, questions, deliveries } = world(t, secret);
    const first = questions.answer('c', 'a1', token('hunter2'), 'phone');
    const again = questions.answer('c', 'a1', token('hunter2'), 'phone');
    await assert.rejects(questions.answer('c', 'a1', token('other'), 'laptop'), { code: 'already-answered', text: /phone/ });
    assert.deepEqual(deliveries.map(({ command }) => command), [{ type: 'answer', askId: 'a1', answer: token('hunter2') }]);
    assert.deepEqual([store.asks.listOpen().length, questions.toTell('c')], [1, []]);

    const kept: Answer = { kind: 'replies', replies: { token: { options: [] } } };
    const over: AgentEvent = { type: 'ask-over', askId: 'a1', answer: kept };
    const event = () => { questions.beforeFolding('c', over); tell(store, over); };
    if (order === 'the event first') event();
    deliveries[0]!.done();
    await Promise.all([first, again]);
    if (order !== 'the event first') event();

    const { answer, by, state } = store.asks.get('c', 'a1')!;
    assert.deepEqual([answer, by, state], [kept, 'phone', 'answered'], order);
    assert.deepEqual(questions.toTell('c'), [], order);
    await questions.answer('c', 'a1', token('hunter2'), 'phone');
    assert.doesNotMatch(JSON.stringify([rows(store), store.asks.get('c', 'a1')]), /hunter2/);
  }
});

test('a secret the agent had before the core ended: the same person hears yes, by a key that says nothing of it; another one that it is answered', async (t) => {
  const { store, questions, deliveries } = world(t, secret);
  void questions.answer('c', 'a1', token('hunter2'), 'phone').catch(() => {});
  // The next core knows nothing of that. The runner tells what it knows, and answers a key it has heard before as it did then.
  const next = over(store);
  const early = next.questions.answer('c', 'a1', token('hunter2'), 'phone');
  assert.equal(next.deliveries[0]!.key, deliveries[0]!.key);
  assert.doesNotMatch(deliveries[0]!.key, /hunter2/);
  next.deliveries[0]!.done();
  await early;
  assert.equal(store.asks.get('c', 'a1')!.by, 'phone');

  const second = world(t, secret);
  tell(second.store, { type: 'ask-over', askId: 'a1', answer: { kind: 'replies', replies: { token: { options: [] } } } });
  const late = second.questions.answer('c', 'a1', token('hunter2'), 'phone');
  second.deliveries[0]!.done();
  await late;
  const other = second.questions.answer('c', 'a1', token('mine'), 'laptop');
  assert.notEqual(second.deliveries[1]!.key, second.deliveries[0]!.key);
  second.deliveries[1]!.fail(Object.assign(new Error(''), { code: 'ask-gone' }));
  await assert.rejects(other, { code: 'already-answered' });
});

test('a person who types another secret after a restart hears that they have answered already', async (t) => {
  const { store, questions, deliveries } = world(t, secret);
  const other = questions.answer('c', 'a1', token('other'), 'phone');
  // The runner had one of theirs before this core came.
  deliveries[0]!.fail(Object.assign(new Error(''), { code: 'already-answered' }));
  await assert.rejects(other, { code: 'already-answered', text: /You have answered/ });
  assert.equal(store.asks.listOpen().length, 1, 'the agent says itself when it is over');
});

test('a secret the agent does not take can be given again', async (t) => {
  const { questions, deliveries } = world(t, secret);
  const first = questions.answer('c', 'a1', token('x'), 'phone');
  deliveries[0]!.fail(Object.assign(new Error('Too short'), { code: 'wrong-answer' }));
  await assert.rejects(first, { code: 'wrong-answer', text: 'Too short' });
  const second = questions.answer('c', 'a1', token('longer'), 'phone');
  assert.notEqual(deliveries[1]!.key, deliveries[0]!.key);
  deliveries[1]!.done();
  await second;
});

test('a secret that does not reach the agent leaves the question open', async (t) => {
  const { store, questions, deliveries } = world(t, secret);
  const lost = questions.answer('c', 'a1', token('x'), 'phone');
  deliveries[0]!.fail(Object.assign(new Error('let go'), { code: 'let-go' }));
  await assert.rejects(lost, { code: 'closing' });
  assert.equal(store.asks.listOpen().length, 1);
});
