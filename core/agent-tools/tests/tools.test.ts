import assert from 'node:assert/strict';
import { test } from 'node:test';

import { GoalLineSchema } from '../../../protocol/goals.ts';
import { levels } from '../../goals/levels.ts';
import { HelperStartSchema, listed, toolsFor } from '../tools.ts';
import { deskWorld } from './help.ts';

const names = (tools: { name: string }[]) => tools.map(({ name }) => name);
const four = ['goal_open', 'goal_prove', 'goal_ask', 'goal_ready'];

test('with delegation off one short tool is left, with which an agent asks for helpers', () => {
  const tools = toolsFor(levels.saver);
  assert.deepEqual(names(tools), [...four, 'helper_start']);
  const asking = JSON.stringify(listed(tools.at(-1)!));
  assert.match(asking, /The person may be asked first/);
  assert.ok(asking.length / 3.6 < 130, `${asking.length / 3.6} tokens`);
  assert.deepEqual(names(toolsFor(levels.balanced)), [...four, 'helper_start', 'helper_wait', 'helper_look']);
});

test('a helper gets no helpers of its own, and only what counts from it', () => {
  assert.deepEqual(names(toolsFor(levels.thorough, { isHelper: true })), ['goal_prove']);
});

test('without goals only the helpers, or the way to ask for them, and the screens are left', () => {
  assert.deepEqual(toolsFor(levels.plain), toolsFor(levels.saver).slice(-1));
  assert.deepEqual(toolsFor(levels.plain, { isHelper: true }), []);
  for (const isHelper of [false, true]) assert.deepEqual(names(toolsFor({ ...levels.plain, surfaces: true }, { isHelper })), [...(isHelper ? [] : ['helper_start']), 'surface_put', 'surface_data', 'surface_wait']);
  assert.deepEqual(names(toolsFor({ ...levels.plain, delegation: levels.balanced.delegation })), ['helper_start', 'helper_wait', 'helper_look']);
});

test('all seven tools together stay under 1,075 tokens', (t) => {
  const tokens = JSON.stringify(toolsFor(levels.thorough).map(listed)).length / 3.6;
  t.diagnostic(`seven tools: ${Math.round(tokens)} tokens, four: ${Math.round(JSON.stringify(toolsFor(levels.saver).map(listed)).length / 3.6)}`);
  assert.ok(tokens < 1075, `${tokens} tokens`);
});

test('the three tools of surfaces stay under 160 tokens together, for a helper too, and are gone with their switch', async (t) => {
  const surfaces = ['surface_put', 'surface_data', 'surface_wait'];
  const three = toolsFor({ ...levels.saver, surfaces: true }).slice(-surfaces.length);
  assert.deepEqual(names(three), surfaces);
  const tokens = JSON.stringify(three.map(listed)).length / 3.6;
  t.diagnostic(`three tools: ${tokens.toFixed(1)} tokens`);
  assert.ok(tokens < 160, `${tokens} tokens`);
  assert.match(three[0]!.says!, /chart.*design.*read skill draw/, 'what it is for stands there: few agents read a skill to find out');
  for (const { inputSchema } of three.map(listed)) assert.deepEqual([inputSchema.type, 'required' in inputSchema], ['object', false]);
  assert.deepEqual(names(toolsFor({ ...levels.saver, surfaces: true }, { isHelper: true })), ['goal_prove', ...surfaces]);

  const { call, desk, settings } = deskWorld(t, { surfaces: true });
  assert.deepEqual(names(desk.tools('maker')).slice(-3), surfaces);
  assert.equal((await call('surface_put', { title: 'x', drawing: 'x' })).text, 'Done.');
  settings.change('p', { surfaces: false });
  assert.equal(await desk.call('maker', 'surface_put', {}, new AbortController().signal), null);
});

test('what is listed is an object with plain fields, which every provider takes', () => {
  for (const { name, inputSchema } of toolsFor(levels.thorough).map(listed)) {
    assert.equal(inputSchema.type, 'object', name);
    for (const word of ['anyOf', 'oneOf', 'allOf', '$schema']) assert.ok(!(word in inputSchema), `${name}: ${word}`);
    assert.doesNotMatch(JSON.stringify(inputSchema), /\$ref/);
  }
});

test('waiting for a yes of the person is no failure, whatever the agent calls meanwhile', async (t) => {
  const { call, openGoal, store, goals } = deskWorld(t);
  await openGoal();
  store.chats.change('maker', { options: { model: null, effort: null, permission: 'ask', fast: false } });
  const { id } = goals.lines()[0]!;
  for (const [name, input] of [['goal_prove', { kind: 'tests', command: 'node --test' }], ['goal_prove', { kind: 'tests', command: 'npm test' }], ['goal_ready', {}], ['goal_ask', { question: 'And now?' }]] as const) {
    const { ok, text } = await call(name, input);
    assert.deepEqual([ok, /was asked/.test(text), /End your turn/.test(text)], [true, true, true], `${name}: ${text}`);
  }
  assert.match(goals.lines([id])[0]!.question!.text, /node --test$/, 'one question at a time');
});

test('an agent hears that the person was asked about a failure only where they were', async (t) => {
  const { call, openGoal, store, settings } = deskWorld(t);
  settings.fix('maker', 'p', undefined, { id: 'w', name: 'Mine', uses: [], steps: [{ kind: 'run', id: 'a', command: 'exit 3', fails: 'back', times: 1 }, { kind: 'land', id: 'b', how: null }] });
  await openGoal();
  store.chats.change('maker', { options: { model: null, effort: null, permission: 'ask', fast: false } });
  const red = async () => (await call('goal_prove', { kind: 'tests', command: 'exit 3' })).text;
  await call('goal_ask', { question: 'Blue or green?' });
  const first = await red();
  assert.doesNotMatch(first, /as often as/, 'they were asked something else');
  assert.match(first, /fails once more, the person is asked/);
  store.goals.change(store.goals.list()[0]!.id, { state: 'working', question: null });
  assert.match(await red(), /as often as the person allows/);
});

test('from opening to ready: each answer says what is the case and what to do next', async (t) => {
  const { call, openGoal, goals } = deskWorld(t);
  const opened = await openGoal();
  assert.ok(opened.ok);
  assert.match(opened.text, /Faster list.*tests/);
  const refused = await call('goal_ready');
  assert.equal(refused.ok, false);
  assert.match(refused.text, /^Not ready: still wanted: tests\. Run them with goal_prove/);
  const shown = await call('goal_prove', { kind: 'tests', command: 'true' });
  assert.ok(shown.ok);
  assert.match(shown.text, /passed.*goal_ready/);
  const ready = await call('goal_ready');
  assert.ok(ready.ok);
  assert.match(ready.text, /End your turn/);
  assert.equal(goals.lines()[0]!.state, 'ready');
  assert.match((await call('goal_ready')).text, /already.*End your turn/);
});

test('called again once the person is content it ends the goal, or says what speaks against that', async (t) => {
  const { call, openGoal, goals, store, makes, clock } = deskWorld(t);
  await openGoal();
  await call('goal_prove', { kind: 'tests', command: 'true' });
  assert.match((await call('goal_ready')).text, /End your turn.*content.*call goal_ready again: that ends the goal/);
  const again = await call('goal_ready');
  assert.deepEqual([again.ok, again.text], [false, 'The goal is ready already, and the person looks at it. End your turn.']);
  const writes = () => {
    const { runnerSeq } = store.chats.get('maker')!;
    if (runnerSeq === 0) store.beginRun('maker', 'talk');
    store.foldEvents('maker', 0, [{ seq: runnerSeq + 1, at: (clock.now += 10), event: { type: 'words', itemId: `w${clock.now}`, who: 'person', full: 'Good, end it' } }]);
  };
  makes('a.txt', 'two\n');
  writes();
  assert.match((await call('goal_ready')).text, /^Not ended: files have changed since you showed it\..*goal_prove/);
  // What was shown anew is called ready anew.
  const shows = async () => { await call('goal_prove', { kind: 'tests', command: 'true' }); writes(); assert.ok((await call('goal_ready')).ok); };
  await shows();
  const { ok, text } = await call('goal_ready');
  assert.deepEqual([ok, /^Not ended: not all of it is merged yet: \S+ \(not committed: a\.txt\)\..*call goal_ready once more: that ends it/.test(text)], [false, true], text);
  makes('a.txt', 'one\n');
  await shows();
  const ended = await call('goal_ready');
  assert.deepEqual([ended.ok, ended.text, goals.lines()[0]!.state], [true, 'The goal is over.', 'done']);
});

test('changed after it was shown, perhaps by another chat: that is told once, then its agent decides', async (t) => {
  const { call, openGoal, goals, store, makes, clock } = deskWorld(t);
  await openGoal();
  makes('a.txt', 'two\n');
  await call('goal_prove', { kind: 'tests', command: 'true' });
  await call('goal_ready');
  makes('a.txt', 'three\n');
  // A look at its page is enough to send it back to work.
  await goals.see(goals.lines()[0]!.id);
  assert.equal(goals.lines()[0]!.state, 'working');
  assert.doesNotMatch((await call('goal_ready')).text, /once more/, 'the person has said nothing yet');
  store.beginRun('maker', 'talk');
  store.foldEvents('maker', 0, [{ seq: 1, at: (clock.now += 10), event: { type: 'words', itemId: 'w', who: 'person', full: 'End it' } }]);
  assert.match((await call('goal_ready')).text, /^Not ended: files have changed.*once more: that ends it/);
  assert.deepEqual([(await call('goal_ready')).text, goals.lines()[0]!.state], ['The goal is over.', 'done']);
});

test('without Git it is told once that nobody can tell what is merged, then it ends', async (t) => {
  const { call, openGoal, goals, makes, store, clock } = deskWorld(t, {}, { git: false });
  await openGoal();
  await call('goal_prove', { kind: 'tests', command: 'true' });
  await call('goal_ready');
  store.beginRun('maker', 'talk');
  store.foldEvents('maker', 0, [{ seq: 1, at: (clock.now += 10), event: { type: 'words', itemId: 'w', who: 'person', full: 'End it' } }]);
  makes('a.txt', 'three\n');
  await goals.see(goals.lines()[0]!.id);
  assert.equal(goals.lines()[0]!.state, 'working');
  assert.match((await call('goal_ready')).text, /^Not ended: without Git nobody can tell.*once more/);
  assert.equal((await call('goal_ready')).text, 'The goal is over.');
});

test('what an agent reads of goal_ready before it calls it stays as it is: another text would cost every open chat its cache', (t) => {
  const { desk } = deskWorld(t);
  const { description, inputSchema } = desk.tools('maker').find(({ name }) => name === 'goal_ready')!;
  assert.equal(description, 'Say that the goal is reached. Refused with what is still wanted. The person looks at it, and CinderTrack lands it: do not merge or push yourself.');
  assert.deepEqual(inputSchema.properties, {});
});

test('what an agent reads of helper_look before it calls it stays as it is too, though its answer has the presets', (t) => {
  const { desk } = deskWorld(t, { level: 'thorough' });
  const { inputSchema } = desk.tools('maker').find(({ name }) => name === 'helper_look')!;
  assert.equal((inputSchema.properties!.agents as { description: string }).description, 'Lists models of this provider, or "all"');
});

test('red tests come back with the end of their output, and not as a success', async (t) => {
  const { call, openGoal } = deskWorld(t);
  await openGoal();
  const red = await call('goal_prove', { kind: 'tests', command: 'echo "expected 3, got 4"; exit 1' });
  assert.equal(red.ok, false);
  assert.match(red.text, /failed[^]*expected 3, got 4/);
  const huge = await call('goal_prove', { kind: 'tests', command: 'for i in 1 2 3 4 5 6 7 8 9; do printf "%0500d" 0; done; exit 1' });
  assert.ok(huge.text.length < 2000, `${huge.text.length}`);
});

test('a measure is told with its number, and one without a number as such', async (t) => {
  const { call, openGoal } = deskWorld(t);
  await openGoal();
  const good = await call('goal_prove', { kind: 'measure', command: 'echo 16.4 ms', target: '< 17' });
  assert.ok(good.ok);
  assert.match(good.text, /16\.4.*< 17.*still wanted: tests/i);
  const bad = await call('goal_prove', { kind: 'measure', command: 'echo 18', target: '< 17' });
  assert.deepEqual([bad.ok, /18.*misses.*< 17/.test(bad.text)], [false, true]);
  const unclear = await call('goal_prove', { kind: 'measure', command: 'echo 12,000 ms', target: '< 17 ms' });
  assert.deepEqual([unclear.ok, /"12,000" can be read.*like 12000/.test(unclear.text)], [false, true]);
  assert.match((await call('goal_prove', { kind: 'measure', command: 'echo none' })).text, /no number/);
});

test('without tests "missing" is taken as an answer', async (t) => {
  const { call, openGoal } = deskWorld(t);
  await openGoal();
  const said = await call('goal_prove', { kind: 'missing', text: 'There are no tests in this project' });
  assert.ok(said.ok);
  assert.match(said.text, /goal_ready/);
  assert.ok((await call('goal_ready')).ok);
});

test('what is wrong with a call is said in words, never as a stack', async (t) => {
  const { call, openGoal } = deskWorld(t);
  assert.match((await call('goal_open', { title: 'x' })).text, /wish is missing/);
  assert.match((await call('goal_open', 'nonsense')).text, /Nothing was done.*object/);
  assert.match((await call('goal_open', { title: 3, wish: 'x' })).text, /title/);
  assert.match((await call('goal_prove', { kind: 'missing', text: 'x' })).text, /no goal.*goal_open/);
  await openGoal();
  assert.match((await call('goal_prove', { kind: 'tests' })).text, /command is missing/);
  assert.match((await call('goal_prove', { kind: 'guess' })).text, /kind/);
  assert.match((await call('goal_prove', { kind: 'read', text: 'x' })).text, /found is missing.*fixed is missing/);
});

test('a fault of the core is written down there and told in one sentence', async (t) => {
  const { call, openGoal, store } = deskWorld(t);
  await openGoal();
  const written = t.mock.method(console, 'error', () => {});
  t.mock.method(store.goalChats, 'ofChat', () => {
    throw new Error('disk I/O error');
  });
  const { ok, text } = await call('goal_ready');
  assert.equal(ok, false);
  assert.doesNotMatch(text, /disk I\/O|\bat \w+|\.ts/);
  assert.equal(written.mock.callCount(), 1);
});

test('asking: the person sees the question, and until the answer the agent is told to end its turn', async (t) => {
  const { call, openGoal, goals } = deskWorld(t);
  await openGoal();
  const asked = await call('goal_ask', { question: 'Keep the old column?', options: ['Yes', 'No'] });
  assert.ok(asked.ok);
  assert.match(asked.text, /End your turn/);
  const { id, ...question } = goals.lines()[0]!.question!;
  assert.deepEqual(question, { text: 'Keep the old column?', options: ['Yes', 'No'] });
  assert.ok(id);
  for (const name of ['goal_ask', 'goal_ready']) assert.match((await call(name, { question: 'And?' })).text, /waits for the person.*End your turn/);
  goals.answer(goals.lines()[0]!.id, 'Yes');
  assert.ok((await call('goal_ask', { question: 'Sure?' })).ok, 'options may be left out');
});

test('a question about something to be seen brings its pictures, those of the choices under their names', async (t) => {
  const { call, openGoal, goals, kept } = deskWorld(t);
  await openGoal();
  const asked = await call('goal_ask', {
    question: 'Which list?',
    options: [{ label: 'Quiet', picture: 'quiet.png' }, { label: 'Loud', picture: 'loud.png' }, 'Neither'],
    pictures: [{ path: 'now.png', caption: 'As it is' }, { path: 'quiet.png' }],
  });
  assert.ok(asked.ok, asked.text);
  const { question } = GoalLineSchema.parse(goals.lines()[0]);
  assert.deepEqual(question!.options, ['Quiet', 'Loud', 'Neither']);
  assert.deepEqual(question!.pictures!.map(({ path, caption }) => [path, caption]), [
    ['/files/maker/now.png', 'As it is'],
    ['/files/maker/quiet.png', 'Quiet'],
    ['/files/maker/loud.png', 'Loud'],
  ]);
  assert.equal(kept.length, 3, 'each file once');
});

test('who tries a change shows it: pictures are copied, no more than four, and a drawing is none', async (t) => {
  const { call, openGoal, goals, addChat, kept, desk, settings, makes } = deskWorld(t);
  settings.fix('maker', 'p', undefined, { id: 'mine', name: 'Mine', uses: [], steps: [{ kind: 'check', id: 'try', does: 'try', who: null, uses: [], pictures: true, fails: 'back', times: 3 }, { kind: 'land', id: 'end', how: 'pull-request' }] });
  await openGoal();
  const { id } = goals.lines()[0]!;
  makes('a.css', 'two\n');
  addChat('trier', 'free', 'maker');
  goals.join(id, 'trier', 'breaker');
  const tried = (...paths: string[]) => call('goal_prove', { kind: 'tried', text: 'It opens.', found: 0, fixed: 0, pictures: paths.map((path) => ({ path, caption: `Of ${path}` })) }, 'trier');
  assert.match((await tried('gone.jpg')).text, /Nothing was shown.*gone\.jpg/);
  assert.match((await tried('drawn.svg.png')).text, /Nothing was shown.*drawn\.svg\.png/);
  assert.equal((await tried('1.png', '2.png', '3.png', '4.png', '5.png')).ok, false);
  assert.deepEqual((await goals.page(id)).proofs, []);
  const { ok, text } = await tried('desk.png', 'phone.png');
  assert.ok(ok, text);
  assert.match(text, /Kept: \/files\/trier\/desk\.png, \/files\/trier\/phone\.png/, 'to be passed again at a second look');
  assert.deepEqual((await goals.page(id)).proofs[0]!.pictures!.map(({ path, caption }) => [path, caption]), [['/files/trier/desk.png', 'Of desk.png'], ['/files/trier/phone.png', 'Of phone.png']]);

  // A second look: what was kept is not copied again, and still says what it shows.
  const copies = kept.length;
  const again = await call('goal_prove', { kind: 'tried', text: 'Still.', found: 0, fixed: 0, pictures: [{ path: '/files/trier/desk.png' }, { path: 'new.png' }, { path: 'new.png' }] }, 'trier');
  assert.ok(again.ok, again.text);
  assert.deepEqual((await goals.page(id)).proofs[1]!.pictures!.map(({ name, path, caption }) => [name, path, caption]), [['desk.png', '/files/trier/desk.png', 'Of desk.png'], ['new.png', '/files/trier/new.png', undefined]]);
  assert.deepEqual(kept.slice(copies).filter((one) => one.includes('desk')), []);
  const fields = (chatId: string) => Object.keys(desk.tools(chatId).find(({ name }) => name === 'goal_prove')!.inputSchema.properties!);
  assert.deepEqual([fields('maker').includes('pictures'), fields('trier').includes('pictures')], [false, true], 'a maker cannot use it, and its first request stays as it was');
});

test('nobody is asked to choose between pictures that cannot be shown', async (t) => {
  const { call, openGoal, goals } = deskWorld(t);
  await openGoal();
  const { ok, text } = await call('goal_ask', { question: 'Which?', options: [{ label: 'A', picture: 'a.png' }, { label: 'B', picture: 'gone' }] });
  assert.deepEqual([ok, /gone/.test(text), /a\.png/.test(text)], [false, true, false]);
  assert.equal(goals.lines()[0]!.state, 'working');
});

test('the third refused ready tells the agent that the person was asked', async (t) => {
  const { call, openGoal } = deskWorld(t);
  await openGoal();
  await call('goal_ready');
  await call('goal_ready');
  assert.match((await call('goal_ready')).text, /still wanted: tests.*the person was asked.*End your turn/i);
});

test('one goal at a time; a new one may be opened once the last waits for its landing', async (t) => {
  const { call, openGoal, goals } = deskWorld(t);
  await openGoal();
  const second = await openGoal();
  assert.equal(second.ok, false);
  assert.match(second.text, /already.*Faster list/);
  await call('goal_prove', { kind: 'tests', command: 'true' });
  await call('goal_ready');
  assert.ok((await call('goal_open', { title: 'Other', wish: 'Another thing' })).ok);
  // Both are open now: what is shown belongs to the one that is worked on.
  assert.match((await call('goal_ready')).text, /still wanted: tests/);
  assert.deepEqual(goals.lines().map(({ title, state }) => `${title} ${state}`).sort(), ['Faster list ready', 'Other working']);
});

test('a goal the person dropped is not opened again by a late call', async (t) => {
  const { call, openGoal, goals } = deskWorld(t);
  await openGoal();
  goals.drop(goals.lines()[0]!.id);
  const late = await call('goal_prove', { kind: 'tests', command: 'true' });
  assert.equal(late.ok, false);
  assert.match(late.text, /Faster list.*dropped/);
  assert.doesNotMatch(late.text, /goal_open/);
});

test('one that checks for another hears how often it may still fail, and hands that on', async (t) => {
  const { call, openGoal, goals, addChat, settings } = deskWorld(t);
  settings.fix('maker', 'p', undefined, { id: 'w', name: 'Mine', uses: [], steps: [{ kind: 'check', id: 'a', who: null, does: 'read', uses: [], fails: 'back', times: 2 }, { kind: 'land', id: 'b', how: null }] });
  await openGoal();
  addChat('reader');
  goals.join(goals.lines()[0]!.id, 'reader', 'reader');
  const { ok, text } = await call('goal_prove', { kind: 'read', text: 'Two faults', found: 2, fixed: 1 }, 'reader');
  assert.deepEqual([ok, /2 more times, the person is asked.*last message/.test(text), /goal_ask/.test(text)], [false, true, false], text);
});

test('another chat cannot touch the goal, whether it is a stranger or its reader', async (t) => {
  const { call, openGoal, goals, addChat, store } = deskWorld(t);
  await openGoal();
  const { id } = goals.lines()[0]!;
  addChat('stranger');
  addChat('reader');
  goals.join(id, 'reader', 'reader');
  for (const [name, input] of [['goal_prove', { kind: 'missing', text: 'x' }], ['goal_ask', { question: '?' }], ['goal_ready', {}]] as const) {
    assert.equal((await call(name, input, 'stranger')).ok, false, name);
    if (name !== 'goal_prove') assert.match((await call(name, input, 'reader')).text, /Only the chat that works on this goal/);
  }
  assert.equal(goals.lines()[0]!.state, 'working');
  assert.deepEqual(store.proofs.ofGoal(id), []);
  assert.match((await call('goal_prove', { kind: 'read', text: 'Fine', found: 0, fixed: 0 })).text, /Another chat/);
  const read = await call('goal_prove', { kind: 'read', text: 'Two faults', found: 2, fixed: 2 }, 'reader');
  assert.ok(read.ok);
  assert.doesNotMatch(read.text, /goal_ready/, 'that is not for the reader to say');
  assert.equal((await call('goal_prove', { kind: 'read', text: 'Two faults', found: 2, fixed: 1 }, 'reader')).ok, false);
});

test('a chat that was put away gets nothing done', async (t) => {
  const { call, openGoal, store, goals } = deskWorld(t);
  await openGoal();
  store.chats.change('maker', { archivedAt: 5 });
  const { ok, text } = await call('goal_ask', { question: '?' });
  assert.deepEqual([ok, /put away/.test(text)], [false, true]);
  assert.equal(goals.lines()[0]!.state, 'working');
});

test('two calls of one chat at once are done one after the other', async (t) => {
  const { call, openGoal, goals, folder } = deskWorld(t);
  const both = await Promise.all([openGoal(), openGoal()]);
  assert.deepEqual(both.map(({ ok }) => ok), [true, false]);
  // "Ready" sent beside the tests it needs waits for them.
  const [shown, ready] = await Promise.all([call('goal_prove', { kind: 'tests', command: `test -d '${folder}'` }), call('goal_ready')]);
  assert.deepEqual([shown.ok, ready.ok, goals.lines()[0]!.state], [true, true, 'ready']);
});

test('when another chat has to look, the answer names the way there is', async (t) => {
  const on = deskWorld(t, { level: 'thorough' });
  await on.openGoal();
  on.write('b.txt', 'new\n');
  assert.match((await on.call('goal_ready')).text, /tests, read, tried.*helper_start/);
  const off = deskWorld(t);
  // Only a mix no switch allows, so that no text says "helper" by accident.
  off.store.settings.set('maker', 'way', { ...levels.thorough, level: 'own', delegation: levels.saver.delegation });
  await off.openGoal();
  off.write('b.txt', 'new\n');
  const { text } = await off.call('goal_ready');
  assert.match(text, /tests, read, tried.*goal_ask/);
  assert.doesNotMatch(text, /helper/);
});

test('helpers: the caller is named by the core, and waiting holds up nothing else', async (t) => {
  const { call, openGoal, asked, answers } = deskWorld(t, { level: 'balanced' });
  const waited = Promise.withResolvers<{ ok: boolean; text: string }>();
  answers.wait = waited.promise;
  const waiting = call('helper_wait', {});
  assert.ok((await openGoal()).ok);
  assert.ok((await call('helper_start', { task: 'Read the change', role: 'reader', chatId: 'stranger' })).ok);
  waited.resolve({ ok: true, text: 'fox ended' });
  assert.equal((await waiting).text, 'fox ended');
  assert.deepEqual(asked.map(({ chatId, input }) => [chatId, input]), [['maker', {}], ['maker', { task: 'Read the change', role: 'reader' }]]);
  assert.match((await call('helper_start', { task: '  ' })).text, /task/);
});

test('with delegation off, and for a helper, the other helper tools are not there to be called either', async (t) => {
  const { desk, addChat } = deskWorld(t);
  const { signal } = new AbortController();
  assert.equal(await desk.call('maker', 'helper_wait', {}, signal), null);
  addChat('fox', 'free', 'maker');
  for (const name of ['goal_open', 'helper_start']) assert.equal(await desk.call('fox', name, { title: 'x', wish: 'x', task: 'x' }, signal), null);
  const { ok, text } = (await desk.call('fox', 'goal_prove', { kind: 'missing', text: 'x' }, signal))!;
  assert.equal(ok, false);
  assert.doesNotMatch(text, /goal_open/);
});

test('a helper is started by the name of a preset as the person wrote it, a Vietnamese one too', () => {
  assert.deepEqual(['Đọc kỹ', 'đọc-kỹ', 'doc-ky'].map((name) => HelperStartSchema.parse({ task: 'Look', name }).name), ['doc-ky', 'doc-ky', 'doc-ky']);
});
