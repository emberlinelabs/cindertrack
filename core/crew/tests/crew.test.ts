import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import type { Step } from '../../../adapters/testkit/scripted.ts';
import type { AgentEvent } from '../../../protocol/events.ts';
import { order } from '../../../protocol/orders.ts';
import { helperIn, unbegunIn } from '../../../protocol/tool-answers.ts';
import { until } from '../../chats/tests/world.ts';
import { put, sh } from '../../git/tests/repositories.ts';
import { plans } from '../../goals/budget.ts';
import { began, crewWorld, over, permission, person, question, says, waited, wants } from './world.ts';

test('an agent that is not signed in or not there is refused before anybody is asked, and nothing is begun', async (t) => {
  const { lead, call, w } = await crewWorld(t);
  const chatId = await lead();
  const claude = await call(chatId, 'helper_start', { task: 'quick', provider: 'claude' });
  assert.deepEqual([claude.ok, /Claude is not (signed in|installed)/.test(claude.text)], [false, true], claude.text);
  const { ok, text } = await call(chatId, 'helper_start', { task: 'quick', provider: 'nobody' });
  assert.deepEqual([ok, /"nobody" is not allowed.*Allowed: scripted/.test(text)], [false, true], text);
  assert.deepEqual([w.store.chats.lines().length, w.store.asks.listOpen().length], [1, 0]);
  assert.match((await call(chatId, 'helper_start', { task: ' ' })).text, /task/);
  assert.match((await call(chatId, 'helper_start', { task: 'quick', to: 'scripted' })).text, /no helper "scripted"\. To begin one leave "to" out; "provider" is its agent/);
});

test('a subagent has the account of the chat it works for, and no agent names one', { skip: process.platform === 'win32' }, async (t) => {
  const { lead, call, w } = await crewWorld(t);
  const chatId = await lead();
  // One that is not there, for whose it is counts and not that it runs.
  w.store.settings.set('all', 'accounts:scripted', { own: 'Home', more: [{ id: 'w', name: 'Workplace' }] });
  w.store.chats.change(chatId, { options: { ...w.chat(chatId).options, account: 'w' } });
  const { text } = await call(chatId, 'helper_start', { task: 'quick', account: 'own' });
  assert.equal(w.chat(helperIn(text)!).options.account, 'w');
  const told = await call(chatId, 'helper_look', { agents: 'all' });
  assert.doesNotMatch(text + told.text, /Workplace|account/i);
});

test('a model dearer than the cap is refused', async (t) => {
  const { lead, call, start, w } = await crewWorld(t, { delegation: { how: 'chosen', providers: [{ adapter: 'scripted', upTo: 'small' }] } });
  const chatId = await lead();
  const { ok, text } = await call(chatId, 'helper_start', { task: 'quick', model: 'big' });
  assert.deepEqual([ok, /"big" is dearer.*Allowed: small/.test(text)], [false, true], text);
  assert.equal(w.store.chats.lines().length, 1);
  assert.equal(w.chat(await start(chatId, { task: 'quick' })).options.model, 'small');
  const begun = await call(chatId, 'helper_start', { task: 'quick', name: 'fox' });
  assert.deepEqual([w.chat(helperIn(begun.text)!).parentChatId, unbegunIn(begun.text)], [chatId, null], 'the chat shows it by these words');
});

test('a reader or breaker gets no write access to the maker\'s folder: a copy with its open changes, gone afterwards', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  put(w.work, 'a.txt', 'two\n');
  put(w.work, 'new.txt', 'new\n');
  assert.match((await c.call(chatId, 'helper_start', { task: 'x', role: 'reader' })).text, /this chat has none/);
  await c.call(chatId, 'goal_open', { title: 'Two', wish: 'Make it two' });
  // The copy is looked at while its agent works, which ends as soon as it was told.
  const seen: string[][] = [];
  const off = w.store.onChange(() => {
    for (const row of c.helpers(chatId)) {
      const { folder } = w.chat(row.id);
      if (row.state !== 'running' || folder === w.work || seen.some(([id]) => id === row.id) || !fs.existsSync(folder)) continue;
      seen.push([row.id, folder, fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), sh(folder, 'status', '--porcelain'), sh(folder, 'rev-parse', 'HEAD')]);
      put(folder, 'a.txt', 'broken\n');
    }
  });
  for (const role of ['reader', 'breaker']) {
    const id = await c.start(chatId, { task: 'Look at the numbers', role });
    await c.ended(id);
    const [, folder, text, status, head] = seen.find(([one]) => one === id)!;
    assert.notEqual(folder, w.work);
    assert.deepEqual([text, status, head], ['two\n', ' M a.txt\n?? new.txt', sh(w.work, 'rev-parse', 'HEAD')]);
    const { preface, moreFolders } = w.startOf(id);
    assert.ok(!JSON.stringify([preface, moreFolders, w.said(id)]).includes(w.work), 'nobody tells it of the maker\'s folder');
    assert.match(preface!, /Make it two/);
    assert.match(w.said(id)[0]!, /Look at the numbers[^]*goal_prove with kind/);
    await until('its copy is gone', () => !c.row(id).made!.folder);
    assert.equal(fs.existsSync(folder!), false);
  }
  off();
  assert.equal(fs.readFileSync(path.join(w.work, 'a.txt'), 'utf8'), 'two\n');
  assert.deepEqual([sh(w.work, 'worktree', 'list').split('\n').length, sh(w.work, 'branch', '--format=%(refname:short)')], [1, 'main']);
  assert.deepEqual(w.store.goalChats.ofGoal(w.core.goals.lines()[0]!.id).map(({ role }) => role), ['maker', 'reader', 'breaker']);
});

test('whoever tries a change is told to show pictures where the workflow of its maker wants them, and whoever reads it is not', async (t) => {
  const c = await crewWorld(t);
  const chatId = await c.lead();
  const trial = { kind: 'check' as const, id: 'try', does: 'try' as const, who: null, uses: [], pictures: true, fails: 'back' as const, times: 3 };
  c.w.store.settings.set(chatId, 'way', { ...(c.w.store.settings.get(chatId, 'way') as object), workflow: { id: 'w', name: 'Screens', uses: [], steps: [trial, { kind: 'land', id: 'end', how: null }] } });
  put(c.w.work, 'a.txt', 'two\n');
  await c.call(chatId, 'goal_open', { title: 'Two', wish: 'Make it two' });
  const said = async (role: string) => { const id = await c.start(chatId, { task: 'Look', role }); await c.ended(id); return c.w.said(id)[0]!; };
  assert.match(await said('breaker'), /The person wants to see it/);
  assert.doesNotMatch(await said('reader'), /wants to see it/);
});

test('the parent hears of each end once, also after a restart', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long', name: 'fox' });
  c.go('lead');
  await w.turns(chatId, 1);
  // It ends while there is no core.
  await w.restart(async () => c.go('long'));
  await c.ended(id);
  await w.turns(chatId, 2);
  const [text, ...more] = c.told(chatId);
  assert.deepEqual(more, []);
  assert.match(text!, /"fox" \(\w+\) has ended[^]*The long one is done/);
  await w.restart();
  // Known by a turn that began after it: nothing else came in between.
  await w.send(chatId, 'hello');
  await w.turns(chatId, 3);
  assert.equal(c.told(chatId).length, 1);
});

test('three run at once by default, the rest wait and begin by themselves, also after the parent\'s turn', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const ids: string[] = [];
  for (const name of ['a', 'b', 'c', 'd', 'e']) ids.push(await c.start(chatId, { task: name === 'e' ? 'quick' : 'long', name }));
  const states = () => ids.map((id) => w.line(id).helper!).map(({ state, place }) => (place ? `${state} ${place}` : state));
  await until('three work', () => c.helpers(chatId).filter(({ state }) => state === 'running').length === 3);
  assert.deepEqual(states(), ['running', 'running', 'running', 'waiting 1', 'waiting 2']);
  const again = await c.call(chatId, 'helper_start', { task: 'long', name: 'd' });
  assert.match(again.text, /waits its turn, place 1/);
  assert.equal(c.helpers(chatId).length, 5, 'the same call once more, as after a cut line, begins nothing');
  // A raised limit begins those that wait at once.
  assert.match((await c.call(chatId, 'helper_start', { to: ids[3]!, task: 'more' })).text, /has not begun yet/);
  await w.act({ type: 'stop', chatId: ids[3]! });
  assert.deepEqual([c.row(ids[3]!).how, w.rows(ids[3]!).length, states()[4]], ['stopped', 0, 'waiting 1']);
  c.go('lead');
  await w.turns(chatId, 1);
  c.go('long');
  for (const id of ids) await c.ended(id);
  assert.deepEqual(ids.map((id) => c.row(id).how), ['done', 'done', 'done', 'stopped', 'done']);
});

test('a helper\'s use counts for the goal, and one that would break its budget is refused before it begins', async (t) => {
  const used = (input: number) => ({ type: 'used', input, cacheRead: 0, cacheWritten: 0, output: 0 }) as const;
  const c = await crewWorld(t, { script: { eat: [began, person, used(300), over] } });
  plans.scripted = { meter: 'week', week: 1000, models: {} };
  t.after(() => delete plans.scripted);
  const { w } = c;
  w.core.settings.change('p', { caps: { goal: 0.5, chat: null } });
  const chatId = await c.lead();
  await c.call(chatId, 'goal_open', { title: 'Eat', wish: 'Eat' });
  await c.ended(await c.start(chatId, { task: 'eat' }));
  const [goal] = w.core.goals.lines();
  assert.equal(w.core.goals.spentOn(goal!.id).share, 0.3);
  const refused = await c.call(chatId, 'helper_start', { task: 'eat', name: 'second' });
  assert.deepEqual([refused.ok, /20% of the week is left.*used 30% each/.test(refused.text)], [false, true], refused.text);
  assert.equal(c.helpers(chatId).length, 1);
});

test('waiting: one of several, all, one known already, and what was handed over is not told again', async (t) => {
  const c = await crewWorld(t, { script: { lead: [began, person, waited('running'), { step: 'go', file: '$SIGNALS/lead' }, waited('ok'), over] } });
  const { w } = c;
  const chatId = await c.lead();
  assert.match((await c.call(chatId, 'helper_wait')).text, /no helpers/);
  const long = await c.start(chatId, { task: 'long', name: 'slow' });
  const quick = await c.start(chatId, { task: 'quick', name: 'fast' });
  const first = await c.call(chatId, 'helper_wait');
  assert.match(first.text, /"fast"[^]*The quick one is done[^]*Still at work: slow/);
  const all = c.call(chatId, 'helper_wait', { helpers: ['slow', quick], all: true });
  c.go('long');
  const second = await all;
  assert.match(second.text, /"slow"[^]*The long one is done/);
  assert.doesNotMatch(second.text, /fast/);
  assert.match((await c.call(chatId, 'helper_wait', { helpers: ['fast'] })).text, /You know this already.*"fast"/);
  assert.match((await c.call(chatId, 'helper_wait')).text, /told of every end/);
  assert.match((await c.call(chatId, 'helper_wait', { helpers: ['nobody'] })).text, /no helper "nobody".*fast/);
  c.go('lead');
  await w.turns(chatId, 1);
  await until('all is told', () => w.store.helpers.owed().length === 0);
  await w.send(chatId, 'hello');
  await w.turns(chatId, 2);
  assert.deepEqual([c.told(chatId), c.row(long).state], [[], 'ended']);
});

test('what a call that was cut off would have said comes as a message', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  await c.start(chatId, { task: 'long' });
  const cut = new AbortController();
  const waiting = c.call(chatId, 'helper_wait', {}, cut.signal);
  cut.abort();
  await waiting;
  await c.start(chatId, { task: 'quick', name: 'fast' });
  // Given to somebody of whom no act ever shows that it got there.
  assert.match((await c.call(chatId, 'helper_wait')).text, /The quick one is done/);
  c.go('lead');
  c.go('long');
  await until('both are told', () => /quick one[^]*long one|long one[^]*quick one/.test(c.told(chatId).join('\n')));
  await until('nothing is left', () => w.store.helpers.owed().length === 0);
  assert.equal(c.told(chatId).join('\n').match(/has ended/g)!.length, 2);
});

test('an end counts as handed over only once its words are there: a core that goes meanwhile loses none', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long', ownFolder: true });
  const told: string[] = [];
  // Behind all that the core does at once, and before Git has answered.
  w.store.onChange(() => queueMicrotask(() => {
    const end = w.store.helpers.lastEnd(id);
    if (end) told.push(end.told);
  }));
  const waiting = [c.call(chatId, 'helper_wait'), c.call(chatId, 'helper_wait')];
  c.go('long');
  for (const { text } of await Promise.all(waiting)) assert.match(text, /The long one is done/);
  assert.deepEqual([told[0], w.store.helpers.lastEnd(id)!.told], ['no', 'handed']);
  c.go('lead');
});

test('waiting lets go when the person writes, and when they stop the chat', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  await c.start(chatId, { task: 'long' });
  const waiting = c.call(chatId, 'helper_wait');
  await w.send(chatId, 'what now?');
  assert.match((await waiting).text, /The person has written.*End your turn/);
  c.go('long');
  c.go('lead');
});

test('into a turn that runs an end is steered; ends that come together are one message', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead('listen');
  for (const name of ['a', 'b']) await c.start(chatId, { task: 'long', name });
  await until('both work', () => c.helpers(chatId).every(({ state }) => state === 'running'));
  c.go('long');
  await until('it hears', () => c.told(chatId).length > 0);
  assert.equal(w.of(chatId, 'turn').length, 1, 'in the same turn');
  c.go('lead');
  await until('all is told', () => w.store.helpers.owed().length === 0);
  assert.equal(c.told(chatId).join('\n').match(/has ended/g)!.length, 2);
});

test('Stop in the parent stops its helpers first, unless the setting leaves them; what they bring then waits for the person', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const one = await c.lead();
  const ids: string[] = [];
  for (const name of ['a', 'b', 'c', 'd']) ids.push(await c.start(one, { task: 'long', name }));
  await until('they work', () => c.helpers(one).filter(({ state }) => state === 'running').length === 3);
  await w.act({ type: 'stop', chatId: one });
  for (const id of ids) assert.equal((await c.ended(id)).how, 'stopped');
  await w.turns(one, 1);
  assert.deepEqual([w.store.helpers.owed(), w.line(one).queue, w.chat(one).runId !== null], [[], [], true]);
  assert.equal(w.rows(ids[3]!).length, 0, 'the one that waited never began');

  w.store.settings.set('all', 'helpers-on-stop', 'leave');
  const two = await c.lead();
  const left = await c.start(two, { task: 'long' });
  await until('it works', () => c.row(left).state === 'running');
  await w.act({ type: 'stop', chatId: two });
  await w.turns(two, 1);
  c.go('long');
  assert.equal((await c.ended(left)).how, 'done');
  await until('it waits with the parent', () => w.line(two).queue.length === 1);
  assert.deepEqual([w.line(two).queueHeld, w.of(two, 'turn').length], [true, 1], 'nothing sets a stopped chat going');
  await w.send(two, 'go on');
  await w.turns(two, 3);
  assert.match(w.said(two).slice(1).join('\n'), /has ended[^]*> go on/);
});

test('a question about the task goes to the parent, whose answer comes by helper_start; a permission stands with the person', async (t) => {
  const script = {
    ask: [began, person, ...wants('q1', question), says('Painted'), over],
    allow: [began, person, ...wants('p1', permission), says('Removed'), over],
  };
  const c = await crewWorld(t, { script, permission: 'ask' });
  const { w } = c;
  const chatId = await c.lead();
  const asks = await c.start(chatId, { task: 'ask', name: 'painter' });
  const heard = await c.call(chatId, 'helper_wait', { all: true });
  assert.match(heard.text, /"painter" \(\w+\) asks you[^]*Which colour\?\n- Red\n- Blue/);
  assert.equal(w.line(asks).helper!.asks, 'parent');
  assert.match((await c.call(chatId, 'helper_start', { to: 'painter', task: 'green' })).text, /takes one of these.*Red \| Blue/);
  assert.ok((await c.call(chatId, 'helper_start', { to: 'painter', task: 'blue' })).ok);
  assert.match((await c.call(chatId, 'helper_wait')).text, /Painted/);
  const [row] = w.of(asks, 'ask');
  assert.deepEqual([row!.body.answer, row!.body.by], [{ kind: 'replies', replies: { colour: { options: ['b'] } } }, 'the agent of "lead"']);

  const allow = await c.start(chatId, { task: 'allow' });
  await until('it needs the person', () => w.line(allow).helper!.asks === 'person');
  assert.equal(w.store.helpers.untold(chatId).length, 0, 'no agent is asked to allow it');
  await w.act({ type: 'answer', chatId: allow, askId: 'p1', answer: { kind: 'choice', choiceId: 'yes' } });
  assert.equal((await c.ended(allow)).how, 'done');
  assert.equal(w.line(allow).helper!.asks, null);
});

const heard: Step[] = [{ step: 'await', command: 'steer' }, person];
const once = (id: string, allows: boolean) => ({ id, allows, lasts: 'once' as const });
const removes = (command = 'rm x') => ({ ...permission, act: { kind: 'run' as const, command }, choices: [once('yes', true), once('no', false)] });
const nameIn = (text: string) => /as task "allow (\S+)"/.exec(text)![1]!;

test('where the person lets it, the parent allows what its helper asks, by name and for that once; without an answer the person is asked', async (t) => {
  const script = {
    allow: [began, person, ...wants('p1', removes()), ...wants('p2', removes('rm y')), says('Removed'), over],
    leaves: [began, person, ...wants('p1', removes()), over],
  };
  const c = await crewWorld(t, { script, permission: 'auto', delegation: { how: 'same', parentAllows: true } });
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'allow', name: 'cleaner' });
  const first = (await c.call(chatId, 'helper_wait')).text;
  assert.match(first, /"cleaner" \(\w+\) asks for permission[^]*Run:\nrm x/);
  assert.equal(w.line(id).helper!.asks, 'parent');
  const answer = (task: string) => c.call(chatId, 'helper_start', { to: 'cleaner', task });
  assert.match((await answer('yes, go on')).text, /waits for a permission: give "allow /);
  assert.match((await answer(`allow ${nameIn(first)} but only x`)).text, /no other word/);
  assert.ok((await answer(`allow ${nameIn(first)}`)).ok);
  const second = (await c.call(chatId, 'helper_wait')).text;
  assert.match(second, /rm y/);
  // The same call again is one that was sent twice, and other words by the old name come too late.
  await answer(`allow ${nameIn(first)}`);
  assert.match((await answer(`Allow ${nameIn(first)}`)).text, /does not wait for your answer any more/);
  assert.equal(w.of(id, 'ask')[1]!.body.state, 'open', 'a yes to one is none to the next');
  assert.ok((await answer(`refuse ${nameIn(second)} y is still needed`)).ok);
  await c.ended(id);
  assert.deepEqual(w.of(id, 'ask').map(({ body }) => [body.answer, body.by]), [
    [{ kind: 'choice', choiceId: 'yes' }, 'the agent of "lead"'],
    [{ kind: 'choice', choiceId: 'no', note: 'y is still needed' }, 'the agent of "lead"'],
  ]);

  const left = await c.start(chatId, { task: 'leaves' });
  await until('the parent is asked', () => w.line(left).helper!.asks === 'parent');
  c.go('lead');
  await w.turns(chatId, 2);
  await until('the person is asked', () => w.line(left).helper!.asks === 'person');
});

test('a yes that comes too late begins nothing, and what has come to the person is theirs, while the parent can still say a word', async (t) => {
  const c = await crewWorld(t, { script: { allow: [began, person, { type: 'ask', askId: 'p1', ask: removes() }, ...heard, { step: 'await', command: 'answer' }, over] }, permission: 'auto', delegation: { how: 'same', parentAllows: true } });
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'allow', name: 'cleaner' });
  const name = nameIn((await c.call(chatId, 'helper_wait')).text);
  const answer = (task: string) => c.call(chatId, 'helper_start', { to: 'cleaner', task });
  for (let n = 0; n < 11; n++) c.clock.skip(61_000);
  assert.equal(w.line(id).helper!.asks, 'person');
  assert.match((await answer(`allow ${name}`)).text, /does not wait for your answer any more/);
  assert.match((await answer('also look at y')).text, /was told/);
  assert.equal(w.of(id, 'ask')[0]!.body.state, 'open');
  await w.act({ type: 'answer', chatId: id, askId: 'p1', answer: { kind: 'choice', choiceId: 'no' } });
  await c.ended(id);
  const { run } = c.row(id);
  assert.match((await answer(`Allow ${name}`)).text, /does not wait for your answer any more/);
  assert.deepEqual([c.row(id).state, c.row(id).run], ['ended', run]);
});

test('switched off, or with a parent that is asked itself from now on, what waits comes to the person at once and stays there', async (t) => {
  const c = await crewWorld(t, { script: { allow: [began, person, ...wants('p1', removes()), over] }, permission: 'auto', delegation: { how: 'same', parentAllows: true } });
  const { w } = c;
  const chatId = await c.lead();
  const [one, other] = [await c.start(chatId, { task: 'allow', name: 'a' }), await c.start(chatId, { task: 'allow', name: 'b' })];
  await until('both ask the parent', () => [one, other].every((id) => w.line(id).helper!.asks === 'parent'));
  const { options: now } = w.chat(chatId);
  w.store.chats.change(chatId, { options: { ...now, permission: 'edits' } });
  await until('both ask the person', () => [one, other].every((id) => w.line(id).helper!.asks === 'person'));
  w.store.chats.change(chatId, { options: now });
  assert.equal(w.line(one).helper!.asks, 'person');
});

test('a permission that waits for the parent outlives the core, and its name still answers it', async (t) => {
  const c = await crewWorld(t, { script: { allow: [began, person, ...wants('p1', removes()), over] }, permission: 'auto', delegation: { how: 'same', parentAllows: true } });
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'allow', name: 'cleaner' });
  const name = nameIn((await c.call(chatId, 'helper_wait')).text);
  await w.restart();
  await until('it still asks the parent', () => w.line(id).helper!.asks === 'parent');
  assert.ok((await c.call(chatId, 'helper_start', { to: 'cleaner', task: `allow ${name}` })).ok);
  await c.ended(id);
  assert.deepEqual(w.of(id, 'ask').map(({ body }) => body.answer), [{ kind: 'choice', choiceId: 'yes' }]);
});

test('with a question and a permission open at once, words go to the question and a name to the permission', async (t) => {
  const both: Step[] = [{ type: 'ask', askId: 'p1', ask: removes() }, { type: 'ask', askId: 'q1', ask: question }, { step: 'await', command: 'answer' }, { step: 'await', command: 'answer' }];
  const c = await crewWorld(t, { script: { both: [began, person, ...both, over] }, permission: 'auto', delegation: { how: 'same', parentAllows: true } });
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'both', name: 'two' });
  await until('both stand there', () => w.of(id, 'ask').length === 2);
  assert.ok((await c.call(chatId, 'helper_start', { to: 'two', task: 'red' })).ok);
  const { answer } = w.of(id, 'ask').find(({ body }) => body.ask.kind === 'question')!.body;
  assert.deepEqual(answer, { kind: 'replies', replies: { colour: { options: ['r'] } } });
  assert.equal(w.of(id, 'ask').find(({ body }) => body.ask.kind === 'permission')!.body.state, 'open');
});

test('a rule that wants to be asked, words too long to be seen whole, or a parent that is asked itself: only the person allows', async (t) => {
  const script = {
    pushes: [began, person, ...wants('p1', removes('git push')), over],
    long: [began, person, ...wants('p1', removes(`rm ${'x'.repeat(12_000)}`)), over],
    allow: [began, person, ...wants('p1', removes()), over],
  };
  const c = await crewWorld(t, { script, permission: 'auto', delegation: { how: 'same', parentAllows: true } });
  const { w } = c;
  w.store.rules.add({ id: 'r1', projectId: null, of: 'command', text: 'git push', how: 'ask', at: 1 });
  const chatId = await c.lead();
  for (const task of ['pushes', 'long']) {
    const id = await c.start(chatId, { task });
    await until(`${task}: the person is asked`, () => w.line(id).helper!.asks === 'person');
    await w.act({ type: 'answer', chatId: id, askId: 'p1', answer: { kind: 'choice', choiceId: 'no' } });
    await c.ended(id);
  }
  const chat = w.chat(chatId);
  w.store.chats.change(chatId, { options: { ...chat.options, permission: 'ask' } });
  const id = await c.start(chatId, { task: 'allow' });
  await until('the person is asked', () => w.line(id).helper!.asks === 'person');
});

test('a question its parent leaves without an answer goes on to the person', async (t) => {
  const c = await crewWorld(t, { script: { ask: [began, person, ...wants('q1', question), over] } });
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'ask' });
  await until('it asks', () => w.line(id).helper!.asks === 'parent');
  c.go('lead');
  await w.turns(chatId, 2);
  await until('the person is asked', () => w.line(id).helper!.asks === 'person');
  assert.match(c.told(chatId)[0]!, /Which colour/);
  await w.act({ type: 'answer', chatId: id, askId: 'q1', answer: { kind: 'replies', replies: { colour: { options: ['r'] } } } });
  await c.ended(id);
});


test('after ten minutes the person is asked, and of silence the parent hears once', async (t) => {
  const c = await crewWorld(t, { script: { ask: [began, person, ...wants('q1', question), over], hears: [began, person, ...heard, ...heard, over] } });
  const { w } = c;
  const chatId = await c.lead('hears');
  const [asks, long] = [await c.start(chatId, { task: 'ask' }), await c.start(chatId, { task: 'long', name: 'mole' })];
  await until('both are at it', () => w.line(asks).helper!.asks === 'parent' && w.chat(long).turnId);
  await until('it is told', () => w.store.helpers.untold(chatId).length === 0);
  c.clock.skip(61_000);
  assert.equal(w.line(asks).helper!.asks, 'parent');
  for (let n = 0; n < 11; n++) c.clock.skip(61_000);
  assert.equal(w.line(asks).helper!.asks, 'person');
  await until('it hears of the silence', () => c.told(chatId).length === 2);
  await until('all is told', () => w.store.helpers.owed().length === 0);
  assert.equal(c.told(chatId).join('\n').match(/no sign for 10 minutes/g)!.length, 1);
});

test('of one that has said its last, and of which only the background is left, the parent hears after two minutes, and that is no end', async (t) => {
  const item = { id: 'b1', kind: 'command' as const, title: 'node --test far.test.ts', since: Date.now(), canStop: true };
  const runs = (more = {}): AgentEvent => ({ type: 'background', items: [{ ...item, ...more }] });
  const wait: Step = { step: 'go', file: '$SIGNALS/never' };
  const hears: Step[] = [{ step: 'await', command: 'steer' }, person];
  const c = await crewWorld(t, { script: {
    parent: [began, person, ...hears, ...hears, wait],
    rests: [began, person, runs(), says('My report'), over, wait],
    held: [began, person, runs({ holdsTurn: true }), says('My report'), wait],
    // A long thought after a few words, with something in the background, and a subagent of its own that is at work.
    thinks: [began, person, runs(), says('Let me see'), wait],
    child: [began, person, runs({ kind: 'helper' }), says('It looks'), over, wait],
  } });
  const { w } = c;
  w.core.settings.change('all', { delegation: { ...w.core.settings.of('all').delegation, atOnce: 4 } });
  const chatId = await c.lead('parent');
  const ids: string[] = [];
  for (const task of ['rests', 'held', 'thinks', 'child']) ids.push(await c.start(chatId, { task }));
  await until('all have spoken', () => ids.every((id) => w.of(id, 'words').length === 2 && w.chat(id).background.length === 1));
  await until('two rest', () => [ids[0]!, ids[3]!].every((id) => w.chat(id).turnId === null));
  const silent = () => ids.map((id) => w.store.helpers.news(`${id}.s${w.chat(id).seq}`) !== null);
  c.clock.skip(61_000);
  assert.deepEqual(silent(), [false, false, false, false]);
  c.clock.skip(61_000);
  assert.deepEqual(silent(), [true, true, false, false]);
  await until('it is told', () => c.told(chatId).join('').includes('helper_look'));
  const text = c.told(chatId).join('\n');
  assert.match(text, /has said its last words[^]*node --test far\.test\.ts, for 2 min[^]*not its end[^]*helper_look/);
  for (let n = 0; n < 9; n++) c.clock.skip(61_000);
  assert.deepEqual(silent(), [true, true, true, true]);
  await until('the others too', () => c.told(chatId).join('\n').includes('no sign for 10 minutes'));
  assert.equal(c.told(chatId).join('\n').match(/said its last words/g)!.length, 2);
  assert.doesNotMatch(c.told(chatId).join('\n'), /Only the person can stop/);
  assert.ok(ids.every((id) => c.row(id).state === 'running'));
});

test('a folder of its own begins at the last commit, is told with what stands in it, and goes only when nothing is lost', async (t) => {
  const file = '$SIGNALS/done';
  const c = await crewWorld(t, { script: { make: [began, person, { step: 'process', command: ['sh', '-c', `echo made > b.txt; git add b.txt; git commit -qm made; echo open > c.txt; : > ${file}`] }, { step: 'go', file }, says('Made'), over] } });
  const { w } = c;
  const chatId = await c.lead();
  put(w.work, 'a.txt', 'open\n');
  const { text } = await c.call(chatId, 'helper_start', { task: 'make', name: 'maker', ownFolder: true });
  assert.match(text, /what you have not committed is not in it/);
  const { id } = c.helpers(chatId)[0]!;
  await c.ended(id);
  const { folder, branch } = w.chat(id);
  assert.deepEqual([fs.readFileSync(path.join(folder, 'a.txt'), 'utf8'), fs.existsSync(path.join(w.work, 'b.txt'))], ['one\n', false]);
  const heard = (await c.call(chatId, 'helper_wait')).text;
  assert.match(heard, new RegExp(`${folder}, branch ${branch}, 1 commits, 1 files not committed[^]*b\\.txt \\| 1`));

  const kept = await w.core.crew.removeFolder(id, undefined);
  assert.ok(!kept.gone && kept.loss.commits.length === 1 && kept.loss.files.includes('c.txt'));
  assert.ok(fs.existsSync(folder));
  assert.ok(!kept.gone && (await w.core.crew.removeFolder(id, kept.loss.token)).gone);
  assert.match((await c.call(chatId, 'helper_start', { to: 'maker', task: 'more' })).text, /folder of "maker" is gone/);
});

test('one that was stopped before it had its own folder gets it when it is told to go on', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  w.core.settings.change('all', { delegation: { ...w.core.settings.of('all').delegation, atOnce: 1 } });
  const chatId = await c.lead();
  const first = await c.start(chatId, { task: 'long', name: 'fox' });
  const id = await c.start(chatId, { task: 'quick', name: 'maker', ownFolder: true });
  await w.act({ type: 'stop', chatId: id });
  assert.match((await c.call(chatId, 'helper_start', { to: 'maker', task: 'quick' })).text, /waits its turn[^]*Its folder is its own/);
  c.go('long');
  await c.ended(first);
  assert.equal((await c.ended(id)).how, 'done');
  assert.notEqual(w.chat(id).folder, w.work);
  assert.equal(fs.readFileSync(path.join(w.chat(id).folder, 'a.txt'), 'utf8'), 'one\n');
});

test('the page of a goal names a helper with a folder of its own too, whose tests still prove nothing for the goal', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  await c.call(chatId, 'goal_open', { title: 'G', wish: 'W' });
  const [goal] = w.core.goals.lines();
  const here = await c.start(chatId, { task: 'long', name: 'fox' });
  const apart = await c.start(chatId, { task: 'quick', name: 'owl', ownFolder: true });
  await c.ended(apart);
  const turns = (await w.core.goals.page(goal!.id)).turns.map((turn) => [turn.chatId, turn.role, turn.adapter]);
  assert.deepEqual(turns, [[chatId, 'maker', 'scripted'], [here, 'maker', 'scripted'], [apart, 'maker', 'scripted']]);
  assert.deepEqual(w.store.goalChats.ofGoal(goal!.id).map((one) => one.chatId), [chatId, here]);
});

test('one that ended is gone on with, in its chat; what the person writes there is not told to the parent', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'quick', name: 'fox' });
  await c.call(chatId, 'helper_wait');
  assert.ok((await c.call(chatId, 'helper_start', { to: 'fox', task: 'and this' })).ok);
  assert.match((await c.call(chatId, 'helper_wait')).text, /and this/);
  assert.deepEqual([w.said(id), c.row(id).run], [['> quick', 'The quick one is done', '> and this', 'and this'], 2]);
  // Its end is known by now, so the same words are the next task and no call that was cut off.
  assert.ok((await c.call(chatId, 'helper_start', { to: 'fox', task: 'and this' })).ok);
  assert.match((await c.call(chatId, 'helper_wait')).text, /and this/);
  assert.equal(c.row(id).run, 3);
  assert.notEqual(await c.start(chatId, { task: 'quick', name: 'fox' }), id);
  await c.call(chatId, 'helper_wait');
  await w.send(id, 'hi');
  await w.turns(id, 4);
  assert.deepEqual([c.row(id).state, w.store.helpers.untold(chatId)], ['ended', []]);
  assert.match((await c.call(chatId, 'helper_start', { to: 'fox', task: 'x', provider: 'scripted' })).text, /keeps its agent/);
});

test('one that ended goes on with another model, one at work does not, and one that is not there changes nothing', async (t) => {
  const c = await crewWorld(t);
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long', model: 'small' });
  await until('its turn', () => c.w.chat(id).turnId);
  assert.match((await c.call(chatId, 'helper_start', { to: id, task: 'x', model: 'big' })).text, /is at work/);
  c.go('long');
  await c.call(chatId, 'helper_wait');
  assert.match((await c.call(chatId, 'helper_start', { to: id, task: 'x', model: 'huge' })).text, /no model "huge"/);
  assert.deepEqual([c.row(id).run, c.w.chat(id).options.model], [1, 'small']);
  assert.ok((await c.call(chatId, 'helper_start', { to: id, task: 'quick', model: 'big' })).ok);
  assert.match((await c.call(chatId, 'helper_wait')).text, /The quick one is done/);
  assert.deepEqual([c.row(id).run, c.w.chat(id).options.model], [2, 'big']);
});

test('an agent can look up who may help, with models and efforts, and no dearer than the person allows', async (t) => {
  const c = await crewWorld(t, { delegation: { how: 'any' } });
  const chatId = await c.lead();
  assert.match((await c.call(chatId, 'helper_look', { agents: 'all' })).text, /provider "scripted"\n(- .*\n)*- big/);
  const none = await c.call(chatId, 'helper_look', { agents: 'nobody' });
  assert.deepEqual([none.ok, /There are: .*scripted/.test(none.text)], [false, true], none.text);
  c.w.core.settings.change('all', { delegation: { how: 'chosen', providers: [{ adapter: 'scripted', upTo: 'small' }], atOnce: 3 } });
  const { text } = await c.call(await c.lead(), 'helper_look', { agents: 'scripted' });
  assert.deepEqual([/- small/.test(text), /- big/.test(text)], [true, false], text);
});

test('of a helper the person stopped its parent hears once, with what it left; one that waited for it goes on', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  w.core.settings.change('all', { delegation: { ...w.core.settings.of('all').delegation, atOnce: 1 } });
  const chatId = await c.lead();
  const [fox, owl] = [await c.start(chatId, { task: 'long', name: 'fox' }), await c.start(chatId, { task: 'long', name: 'owl' })];
  c.go('lead');
  await w.turns(chatId, 1);
  await until('it works', () => c.row(fox).state === 'running' && w.chat(fox).turnId);
  await w.act({ type: 'stop', chatId: owl });
  await w.turns(chatId, 2);
  await w.act({ type: 'stop', chatId: fox });
  await w.act({ type: 'stop', chatId: fox });
  assert.equal((await c.ended(fox)).how, 'stopped');
  await w.turns(chatId, 3);
  assert.deepEqual(w.store.helpers.owed(), []);
  const [first, second, ...more] = c.told(chatId);
  assert.deepEqual(more, []);
  assert.match(first!, /the person has stopped your helper "owl" \(\w+\) before it had begun; it left nothing behind\./);
  assert.match(second!, /the person has stopped your helper "fox" \(\w+\) before it was done; no change of its own in your folder is known\./);
  assert.doesNotMatch(second!, /The long one|helper_start/);
});

test('one that a call waits for is told by the answer of that call; a helper stopped before its parent was is told to nobody', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long', name: 'fox' });
  await until('it works', () => w.chat(id).turnId);
  const waiting = c.call(chatId, 'helper_wait');
  await w.act({ type: 'stop', chatId: id });
  assert.match((await waiting).text, /the person has stopped your helper "fox"/);

  const two = await c.lead();
  const other = await c.start(two, { task: 'long', name: 'owl' });
  await until('it works', () => w.chat(other).turnId);
  await Promise.all([w.act({ type: 'stop', chatId: other }), w.act({ type: 'stop', chatId: two })]);
  assert.equal((await c.ended(other)).how, 'stopped');
  await w.turns(two, 1);
  assert.deepEqual([w.store.helpers.untold(two), w.line(two).queue, c.told(two)], [[], [], []]);
});

test('a helper the person stopped, with messages of theirs waiting, is not sent on by its parent', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'quick', name: 'fox' });
  await c.call(chatId, 'helper_wait');
  w.store.outbox.hold(id, 'person');
  w.store.outbox.add(id, { id: 'held', text: 'delete the old backups', files: [] }, 1);
  const { ok, text } = await c.call(chatId, 'helper_start', { to: 'fox', task: 'and this' });
  assert.deepEqual([ok, c.row(id).run, w.line(id).queueHeld], [false, 1, true]);
  assert.match(text, /person has stopped "fox"/);
});

test('a helper the person stopped goes on when they say so, in its chat and with its task, and its parent hears of its end', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long', name: 'fox' });
  await until('it works', () => w.chat(id).turnId);
  await w.core.crew.goOn(id);
  assert.equal(c.row(id).run, 1, 'one at work is left alone');
  await w.act({ type: 'stop', chatId: id });
  assert.equal((await c.ended(id)).how, 'stopped');
  await Promise.all([w.core.crew.goOn(id), w.core.crew.goOn(id)]);
  assert.equal((await c.ended(id)).how, 'done');
  assert.deepEqual([c.row(id).run, c.row(id).task, w.line(id).queueHeld], [2, 'long', false]);
  assert.equal(w.said(id).filter((text) => text.startsWith('> ')).at(-1), `> ${order('helperGoOn')}`);
  await w.core.crew.goOn(id);
  assert.equal(c.row(id).run, 2, 'a late press begins nothing that is done');
  c.go('lead');
  await until('the parent hears', () => c.told(chatId).some((text) => /helper "fox" \(\w+\) (?!.*stopped)/.test(text)));
});

test('a helper stopped before it had begun gets its task when it goes on; one put away or without its folder does not go on', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  w.core.settings.change('all', { delegation: { ...w.core.settings.of('all').delegation, atOnce: 1 } });
  const chatId = await c.lead();
  const fox = await c.start(chatId, { task: 'long', name: 'fox' });
  const owl = await c.start(chatId, { task: 'quick', name: 'owl', ownFolder: true });
  await until('the first works', () => w.chat(fox).turnId);
  await w.act({ type: 'stop', chatId: owl });
  // Written to by the person since, and stopped there: their queue is let go too.
  w.store.outbox.hold(owl, 'person');
  w.store.outbox.add(owl, { id: 'theirs', text: 'hello', files: [] }, 1);
  await w.core.crew.goOn(owl);
  assert.equal(c.row(owl).state, 'waiting');
  c.go('long');
  assert.equal((await c.ended(owl)).how, 'done');
  assert.deepEqual(w.said(owl).filter((text) => text.startsWith('> ')), ['> hello', '> quick']);

  w.store.helpers.change(owl, { how: 'stopped' });
  assert.ok((await w.core.crew.removeFolder(owl, undefined)).gone);
  await assert.rejects(w.core.crew.goOn(owl), /folder of this chat is gone/);
  await w.act({ type: 'archive', chatId: owl, archived: true });
  await assert.rejects(w.core.crew.goOn(owl), /archived/);
  await assert.rejects(w.core.crew.goOn('nobody'), /no such subagent/);
});

test('told to go on at once, its parent hears nothing of the stop; stopped and told again while it begins, it begins once more', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  const id = await c.start(chatId, { task: 'long', name: 'fox', ownFolder: true });
  // While its folder is made.
  assert.equal(c.row(id).state, 'starting');
  for (const _ of ['once', 'twice']) {
    await w.act({ type: 'stop', chatId: id });
    await w.core.crew.goOn(id);
  }
  await until('it works', () => c.row(id).state === 'running' && w.said(id).length > 0);
  assert.deepEqual([c.row(id).run, w.said(id)], [3, ['> long']]);
  w.store.outbox.add(id, { id: 'theirs', text: 'quick', files: [] }, 1);
  await w.act({ type: 'stop', chatId: id });
  await c.ended(id);
  await w.core.crew.goOn(id);
  assert.equal((await c.ended(id)).how, 'done');
  assert.deepEqual(w.said(id).filter((text) => text.startsWith('> ')), ['> long', '> quick', `> ${order('helperGoOn')}`], 'what the person wrote goes first');
  c.go('lead');
  await w.turns(chatId, 2);
  assert.deepEqual(c.told(chatId).filter((text) => text.includes('has stopped')), []);
});

test('a check that was stopped looks at all of it when it goes on, and not at all while its goal lands', async (t) => {
  const c = await crewWorld(t, { script: { '*': [began, person, { step: 'go', file: '$SIGNALS/read' }, over] } });
  const { w } = c;
  const chatId = await c.lead();
  await c.call(chatId, 'goal_open', { title: 'A goal', wish: 'x' });
  const goal = w.store.goals.list()[0]!;
  const id = await c.start(chatId, { task: 'the whole', role: 'reader' });
  await until('it works', () => w.chat(id).turnId);
  await w.act({ type: 'stop', chatId: id });
  await c.ended(id);
  w.store.goals.change(goal.id, { state: 'landing' });
  await assert.rejects(w.core.crew.goOn(id), /just landing/);
  w.store.goals.change(goal.id, { state: 'working' });
  await w.core.crew.goOn(id);
  await until('it is asked again', () => w.said(id).filter((text) => text.startsWith('> ')).length === 2);
  const [first, second] = w.said(id).filter((text) => text.startsWith('> '));
  assert.equal(second, first);
});

test('a helper gets no helpers, a call from a turn that is over is refused, and no goal is ready while one works', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const chatId = await c.lead();
  await c.call(chatId, 'goal_open', { title: 'G', wish: 'W' });
  await c.call(chatId, 'goal_prove', { kind: 'missing', text: 'none' });
  const id = await c.start(chatId, { task: 'long', name: 'fox' });
  await assert.rejects(w.core.crew.start(id, { task: 'x' }), /gets no helpers of its own/);
  assert.match((await c.call(chatId, 'goal_ready')).text, /still work: fox/);
  await assert.rejects(w.act({ type: 'archive', chatId, archived: true }), /fox/);
  c.go('long');
  c.go('lead');
  await c.ended(id);
  await until('all is over', () => w.store.helpers.owed().length === 0 && !w.chat(chatId).turnId && w.line(chatId).queue.length === 0);
  assert.match((await c.call(chatId, 'helper_start', { task: 'quick' })).text, /turn is over/);
});

test('a helper never gets a wider mode than its parent has when it begins', async (t) => {
  const c = await crewWorld(t, { permission: 'edits', delegation: { how: 'same', atOnce: 1 } });
  const { w } = c;
  const chatId = await c.lead();
  await c.start(chatId, { task: 'long', name: 'first' });
  const second = await c.start(chatId, { task: 'quick', name: 'second' });
  assert.equal(w.chat(second).options.permission, 'edits');
  await w.act({ type: 'change', chatId, options: { permission: 'plan' } });
  c.go('long');
  await c.ended(second);
  assert.equal(w.startOf(second).options.permission, 'plan');
});

test('the parent looks how a helper stands without waiting, and stops one itself: it is not told of that again, and may go on with it', async (t) => {
  const c = await crewWorld(t, { script: { slow: [began, person, says('Half of it is done'), { type: 'act', itemId: 'a{n}', act: { kind: 'run', command: 'npm test' }, state: 'running' }, { step: 'go', file: '$SIGNALS/never' }, over] } });
  const chatId = await c.lead();
  assert.match((await c.call(chatId, 'helper_look')).text, /no helpers/);
  const id = await c.start(chatId, { task: 'slow', name: 'fox' });
  await until('it works', () => c.w.chat(id).doing?.text === 'npm test');
  const seen = await c.call(chatId, 'helper_look', { helper: 'fox' });
  assert.match(seen.text, /"fox" \(\w+\) works, just now: run npm test, for \d+ s\. It said last: Half of it is done/);
  assert.match((await c.call(chatId, 'helper_look', { stop: true })).text, /Name the helper/);
  assert.match((await c.call(chatId, 'helper_look', { helper: 'fox', stop: true })).text, /is stopped\. What it changed so far stays/);
  assert.equal((await c.ended(id)).how, 'stopped');
  assert.match((await c.call(chatId, 'helper_look')).text, /"fox" \(\w+\) has ended \(stopped\)/);
  assert.match((await c.call(chatId, 'helper_start', { to: 'fox', task: 'quick' })).text, /works|waits its turn/);
  await until('its second run has ended', () => c.row(id).run === 2 && c.row(id).state === 'ended');
  c.go('lead');
  await until('the parent is told of the second end', () => c.told(chatId).length === 1);
  assert.match(c.told(chatId)[0]!, /The quick one is done/);
  assert.doesNotMatch(c.told(chatId).join(), /stopped/);
});

test('a helper with the name of a preset begins as it says, no further than its parent may go; one that is gone is not used silently', async (t) => {
  const c = await crewWorld(t, { permission: 'edits' });
  const { w } = c;
  const { settings } = w.store;
  const preset = { note: 'Finds things', adapter: 'scripted', model: 'big', effort: 'low', permission: 'free' as const };
  settings.set('all', 'presets', [{ id: 'p1', name: 'Đọc Kỹ', ...preset }, { id: 'p2', name: 'Careful', ...preset, model: null, effort: null, permission: 'read' }, { id: 'p3', name: 'Old', ...preset, model: 'gone' }, { id: 'p4', name: 'Other', ...preset, adapter: 'claude' }]);
  const chatId = await c.lead();
  const { description } = w.core.desk.tools(chatId).find(({ name }) => name === 'helper_start')!.inputSchema.properties!.name as { description: string };
  assert.match(description, /doc-ky \(Finds things\), careful \(Finds things\), old \(Finds things\)$/, 'and none that may not help here');

  const its = async (input: object) => w.chat(await c.start(chatId, { task: 'quick', ...input })).options;
  assert.deepEqual(await its({ name: 'doc-ky' }), { model: 'big', effort: 'low', permission: 'edits', fast: false });
  assert.equal((await its({ name: 'careful' })).permission, 'read');
  assert.equal((await its({ name: 'doc-ky', model: 'small' })).model, 'small', 'what the agent names itself stands before it');
  const { ok, text } = await c.call(chatId, 'helper_start', { task: 'quick', name: 'old' });
  assert.deepEqual([ok, /"Old" names a model that is not there any more/.test(text)], [false, true], text);
  assert.equal(c.helpers(chatId).length, 3);
});

test('an agent that has begun finds a preset made since then among those that can help, and begins it by its name', async (t) => {
  const c = await crewWorld(t);
  const { settings } = c.w.store;
  const chatId = await c.lead();
  const look = async (agents: string) => (await c.call(chatId, 'helper_look', { agents })).text;
  assert.doesNotMatch(await look('all'), /name/, 'nothing is said where there are none');
  const its = { adapter: 'scripted', model: 'big', effort: null, permission: 'ask' as const };
  settings.set('all', 'presets', [
    { id: 'p1', name: 'Close Read', note: 'Reads again', ...its, others: [{ ...its, model: 'small' }] }, { id: 'p2', name: 'Quick', note: '', ...its },
    { id: 'p3', name: 'Old', note: '', ...its, others: [{ ...its, model: 'gone' }] }, { id: 'p4', name: 'Other', note: '', ...its, adapter: 'claude' },
    { id: 'p5', name: 'Close-Read', note: 'Called like the first', ...its },
  ]);
  assert.match(await look('all'), /^name, in place of provider and model: close-read ×2 \(Reads again\), quick\. ×n: n helpers get the task\n\nprovider "scripted"\n/, 'and none that would be refused');
  assert.match(await look('scripted'), /^provider "scripted"/);
  assert.match((await c.call(chatId, 'helper_start', { task: 'quick', name: 'close-read' })).text, /"close-read" .*\n"close-read-2" /);
  c.go('lead');
});

test('the name of a preset with several agents begins one helper for each, as each is to begin; all of them or none', async (t) => {
  const c = await crewWorld(t, { permission: 'edits' });
  const { w } = c;
  const [one, other] = [{ adapter: 'scripted', model: 'big', effort: 'low', permission: 'free' as const }, { adapter: 'scripted', model: 'small', effort: null, permission: 'read' as const }];
  w.store.settings.set('all', 'presets', [
    { id: 'p1', name: 'Review', note: 'Reads again', ...one, others: [other, one] }, { id: 'p2', name: 'Broken', note: '', ...one, others: [{ ...other, model: 'gone' }] }, { id: 'p3', name: 'Mixed', note: '', ...one, others: [{ ...other, adapter: 'claude' }] },
  ]);
  const chatId = await c.lead();
  const { description } = w.core.desk.tools(chatId).find(({ name }) => name === 'helper_start')!.inputSchema.properties!.name as { description: string };
  assert.match(description, /: review ×3 \(Reads again\), broken ×2\. ×n: n helpers get the task$/, 'and none with an agent that may not help here');

  const broken = await c.call(chatId, 'helper_start', { task: 'quick', name: 'broken' });
  assert.deepEqual([broken.ok, /"Broken" names a model that is not there any more/.test(broken.text), c.helpers(chatId).length], [false, true, 0], broken.text);

  const { ok, text } = await c.call(chatId, 'helper_start', { task: 'long', name: 'review' });
  assert.ok(ok, text);
  const begun = c.helpers(chatId);
  assert.deepEqual(begun.map(({ name }) => name), ['review', 'review-2', 'review-3']);
  assert.deepEqual(begun.map(({ id }) => w.chat(id).options).map(({ model, permission }) => [model, permission]), [['big', 'edits'], ['small', 'read'], ['big', 'edits']]);
  for (const { id, name } of begun) assert.ok(text.includes(`"${name}" (${id})`), text);
  assert.equal((await c.call(chatId, 'helper_start', { task: 'long', name: 'review' })).text.match(/"review/g)?.length, 3, 'the same call once more is told of them');
  assert.equal(c.helpers(chatId).length, 3, 'and begins none');
  await c.start(chatId, { task: 'quick', name: 'review', model: 'small' });
  assert.equal(c.helpers(chatId).length, 4, 'a model of its own makes it one');
  for (const name of ['long', 'lead']) c.go(name);
});

test('those the person chose at a step of a workflow begin with one call by the name of the step, and each of them has to show it', async (t) => {
  const c = await crewWorld(t);
  const { w } = c;
  const agents = [{ adapter: 'scripted', model: 'big', effort: 'low' }, { adapter: 'scripted', model: 'small', effort: null }];
  w.core.settings.change('all', { workflow: { id: 'w', name: 'Mine', uses: [], steps: [{ kind: 'check', id: 'a', does: 'read', who: null, agents, uses: [], fails: 'back', times: 3 }, { kind: 'land', id: 'z', how: null }] } });
  const chatId = await c.lead();
  await c.call(chatId, 'goal_open', { title: 'Two', wish: 'Make it two' });
  put(w.work, 'a.txt', 'two\n');
  const { id: goalId } = w.core.goals.lines()[0]!;
  assert.match((await w.core.goals.wanted(goalId)).says, /Have 2 helpers read it: helper_start with role "reader" and name "check-1"/);
  const { ok, text } = await c.call(chatId, 'helper_start', { task: 'quick', name: 'check-1', role: 'reader' });
  assert.ok(ok, text);
  const [first, second] = c.helpers(chatId);
  assert.deepEqual([first, second].map((one) => [one!.name, w.chat(one!.id).options.model]), [['reader', 'big'], ['reader-2', 'small']]);
  assert.equal(w.chat(first!.id).options.effort, 'low');
  const shows = async (id: string) => {
    await c.ended(id);
    assert.ok((await c.call(id, 'goal_prove', { kind: 'read', text: 'Fine', found: 0, fixed: 0 })).ok);
    return (await w.core.goals.page(goalId)).workflow!.steps[0]!;
  };
  const half = await shows(first!.id);
  assert.deepEqual([half.state, half.shown, half.of, half.agents], ['open', 1, 2, agents]);
  assert.match((await w.core.goals.wanted(goalId)).says, /1 of them have shown it.*provider "scripted", model "small"/);
  assert.equal((await shows(second!.id)).state, 'done');
  c.go('lead');
});

test('whoever plans calls each of those who build by a name of its own, and the goal is not ready before one of them has worked', async (t) => {
  const c = await crewWorld(t, { script: { broken: [{ type: 'turn-began', turnId: 't{n}' }, { step: 'person' }, { type: 'turn-over', turnId: 't{n}', how: 'failed', error: { code: 'broken', text: 'It broke' } }] } });
  const { w } = c;
  const builders = [{ adapter: 'scripted', model: 'big', effort: 'low' }, { adapter: 'scripted', model: 'small', effort: null }];
  w.core.settings.change('all', { workflow: { id: 'w', name: 'Mine', uses: [], agent: { adapter: 'scripted', model: 'big', effort: null }, builders, steps: [{ kind: 'run', id: 'a', command: 'true', fails: 'back', times: 3 }, { kind: 'land', id: 'z', how: null }] } });
  const chatId = await c.lead();
  const opened = await c.call(chatId, 'goal_open', { title: 'Two', wish: 'Make it two' });
  assert.match(opened.text, /others write the code.*"worker-1" \(provider "scripted", model "big", effort "low"\), "worker-2"/s);
  put(w.work, 'a.txt', 'two\n');
  const { id: goalId } = w.core.goals.lines()[0]!;
  await c.call(chatId, 'goal_prove', { kind: 'tests', command: 'true' });
  const isBuilt = async () => (await w.core.goals.page(goalId)).workflow!.built;
  assert.deepEqual(await isBuilt(), { state: 'open', agents: builders });
  assert.equal((await c.call(chatId, 'goal_ready', {})).ok, false, 'its tests have passed, but nobody of them wrote it');

  const broken = await c.start(chatId, { task: 'broken', name: 'worker-1' });
  await c.ended(broken);
  assert.ok((await c.call(chatId, 'helper_start', { to: broken, task: 'broken' })).ok);
  await until('its second run', () => c.row(broken).run === 2 && c.row(broken).state === 'ended');
  assert.equal((await isBuilt())!.state, 'open', 'twice called, and nothing done');

  const { ok, text } = await c.call(chatId, 'helper_start', { task: 'quick', name: 'worker-2' });
  assert.ok(ok, text);
  const all = c.helpers(chatId).filter(({ id }) => id !== broken);
  assert.deepEqual(all.map(({ id, name }) => [name, w.chat(id).options.model]), [['worker-2', 'small']], 'one call, one of them');
  await c.ended(all[0]!.id);
  assert.equal((await isBuilt())!.state, 'done');
  assert.ok((await c.call(chatId, 'helper_start', { to: 'worker-2', task: 'quick', model: 'big', effort: 'high' })).ok);
  assert.equal((await isBuilt())!.state, 'done', 'what was done stays so, whoever goes on');
  await c.ended(all[0]!.id);
  assert.doesNotMatch((await w.core.goals.wanted(goalId)).says, /worker-/);
  c.go('lead');
});
