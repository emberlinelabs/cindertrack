import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { surfaceIn } from '../../../protocol/tool-answers.ts';
import { until } from '../../tests/house.ts';
import { asServed } from '../page.ts';
import { world } from './help.ts';

const page = (text: string) => `<!doctype html><p>${text}</p>`;

test('put, change, close and bring back', async (t) => {
  const { put, act, look, line, surfaces } = world(t);
  const first = await put({ title: 'Bench', drawing: ['One'], data: { ms: 3 } });
  assert.deepEqual([first.version, line(first.id).title, line(first.id).madeBy, line(first.id).chatId, line(first.id).kind], [1, 'Bench', 'one', 'a', 'drawing']);
  const screen = look(first.id);
  await until(() => screen.frames.length === 1);
  assert.deepEqual([screen.frame.whole, screen.data], [true, { ms: 3 }]);

  assert.equal((await put({ surface: first.id, page: page('Two') })).version, 2);
  assert.equal(line(first.id).kind, 'page');
  await until(() => screen.frame.version === 2);
  assert.deepEqual([screen.frame.whole, screen.frame.body!.kind, screen.data], [false, 'page', { ms: 3 }]);
  assert.equal((await put({ surface: first.id, data: { ms: 4 } })).version, 2, 'numbers alone are no new version');

  await act({ type: 'surface-back', surfaceId: first.id, version: 1 });
  assert.deepEqual([line(first.id).version, line(first.id).kind], [3, 'drawing']);
  assert.deepEqual(surfaces.versions(first.id).map(({ version, byChat }) => [version, byChat]), [[3, null], [2, 'a'], [1, 'a']]);
  await act({ type: 'surface-close', surfaceId: first.id, closed: true });
  assert.ok(line(first.id).closedAt);
  assert.match(await world_set(first.id), /closed this surface/);
  await act({ type: 'surface-close', surfaceId: first.id, closed: false });
  assert.equal(line(first.id).closedAt, null);
  assert.match((await put({ surface: first.id })).text, /"title":"Bench"[^]*"One"/, 'with nothing but its id it is told');
  await put({ surface: first.id, close: true });
  assert.ok(line(first.id).closedAt, 'its agent can close it too');

  function world_set(id: string) {
    return surfaces.change('a', { surface: id, set: { ms: 5 } }).then(({ text }) => text);
  }
});

test('a change on an old base version is refused with what changed', async (t) => {
  const { put, addChat, act, line } = world(t);
  addChat('b', { adapter: 'two' });
  const { id } = await put({ title: 'Board', drawing: ['One', 'Two'] });
  await assert.rejects(put({ surface: id, drawing: ['Mine'] }, 'b'), /version 1 of "Board" stands there now, made by one in another chat[^]*"Two"[^]*"base": 1/);
  assert.equal((await put({ surface: id, drawing: ['One', 'Three'], base: 1 }, 'b')).version, 2);
  await assert.rejects(put({ surface: id, drawing: ['One', 'Four'] }), /made by two in another chat[^]*- +"Two"\n\+ +"Three"[^]*"base": 2/);
  await assert.rejects(put({ surface: id, drawing: ['x'], base: 9 }), /no version 9/);
  await act({ type: 'surface-back', surfaceId: id, version: 1 });
  await assert.rejects(put({ surface: id, drawing: ['x'] }, 'b'), /the person brought it back/);
  assert.equal(line(id).version, 3);
});

test('two agents on one surface: each hears of the other, and neither is written over', async (t) => {
  const { put, set, addChat, look, line } = world(t);
  addChat('b', { adapter: 'two' });
  const { id } = await put({ title: 'Board', drawing: 'x', data: { mine: 1 } });
  const both = await Promise.allSettled([put({ surface: id, drawing: 'y', base: 1 }), put({ surface: id, drawing: 'z', base: 1 }, 'b')]);
  assert.deepEqual(both.map(({ status }) => status), ['fulfilled', 'rejected']);
  await Promise.all([set(id, { mine: 2 }), set(id, { yours: 3 }, 'b')]);
  const screen = look(id);
  await until(() => screen.frames.length > 0);
  assert.deepEqual(screen.data, { mine: 2, yours: 3 });
  await put({ surface: id, drawing: 'z', base: 2 }, 'b');
  assert.equal(line(id).madeBy, 'two', 'the frame names who made what stands there');
});

test('no other project can see or change it, and nothing is made without a name or a content', async (t) => {
  const { put, store, folder } = world(t);
  const { id } = await put({ title: 'Board', drawing: 'x' });
  store.chats.add({ id: 'far', projectId: 'q', title: 'x', adapter: 'one', folder, createdAt: 0, options: { model: null, effort: null, permission: 'free', fast: false } });
  await assert.rejects(put({ surface: id, drawing: 'y' }, 'far'), /no surface .* in this project/);
  await assert.rejects(put({ surface: id }, 'far'), /no surface/);
  await assert.rejects(put({ drawing: 'x' }), /title is missing/);
  await assert.rejects(put({ title: 'x' }), /needs one of drawing, page or file/);
  await assert.rejects(put({ title: 'x', drawing: 'a', page: 'b' }), /only one of drawing and page/);
  assert.equal(store.surfaces.lines().length, 1);
});

test('the core restarted in between: surface, data, versions and what was typed are there', async (t) => {
  const all = world(t);
  const { id } = await all.put({ title: 'Form', drawing: { field: 'Name', at: '/name' }, data: { name: '', n: 1 } });
  await all.act({ type: 'surface-fill', surfaceId: id, set: { '/name': 'Zoë' } });
  await all.restart({ killed: true });
  assert.match(await all.set(id, { name: 'x', n: 2 }), /typed in \/name/);
  assert.equal((await all.put({ surface: id, drawing: 'y' })).version, 2);
  const screen = all.look(id);
  await until(() => screen.frames.length > 0);
  assert.deepEqual([screen.data, all.surfaces.versions(id).length], [{ name: 'Zoë', n: 2 }, 2]);
});

test('a surface of a chat that is archived is seen and closed, but tells nobody', async (t) => {
  const { put, act, store, look, line, addChat } = world(t);
  const { id } = await put({ title: 'Board', drawing: { button: 'Go' } });
  store.chats.change('a', { archivedAt: 5 });
  const screen = look(id);
  await until(() => screen.frames.length > 0);
  const press = () => act({ type: 'surface-tell', surfaceId: id, version: 1, name: 'Go', values: {} });
  await assert.rejects(press(), { code: 'archived' });
  addChat('b');
  await put({ surface: id, drawing: { button: 'Go on' }, base: 1 }, 'b');
  await press();
  assert.equal(store.surfaces.deeds(id)[0]!.chatId, 'b', 'whoever went on with it hears');
  await act({ type: 'surface-close', surfaceId: id, closed: true });
  assert.ok(line(id).closedAt);
  await assert.rejects(press(), { code: 'closed' });
});

test('50 versions, then the oldest go', async (t) => {
  const { put, act, surfaces } = world(t);
  const { id } = await put({ title: 'Board', drawing: '1' });
  for (let version = 2; version <= 53; version++) await put({ surface: id, drawing: String(version) });
  const versions = surfaces.versions(id).map(({ version }) => version);
  assert.deepEqual([versions.length, versions[0], versions.at(-1)], [50, 53, 4]);
  await assert.rejects(act({ type: 'surface-back', surfaceId: id, version: 3 }), { code: 'not-found' });
});

test('5 MB is the limit of a body, and of its data', async (t) => {
  const { put, set, write, line } = world(t);
  const megabyte = 'x'.repeat(1024 * 1024);
  const { id } = await put({ title: 'Page', page: megabyte.repeat(4) });
  await assert.rejects(put({ surface: id, page: megabyte.repeat(5) }), /5 MB at most/);
  write('big.html', megabyte.repeat(6));
  await assert.rejects(put({ surface: id, file: 'big.html' }), /larger than 5 MB/);
  assert.equal(line(id).version, 1);
  await set(id, { a: megabyte.repeat(3) });
  await assert.rejects(set(id, { b: megabyte.repeat(3) }), /5 MB at most/);
  assert.match(await set(id, { a: megabyte.repeat(4) }), /Done/, 'what is replaced makes room');
});

test('a page or a drawing can come from a file of the project, and from nowhere else', async (t) => {
  const { put, write, line, home } = world(t);
  write('out/page.html', page('x'));
  write('drawing.json', '["a", {"button": "b"}]');
  assert.equal(line((await put({ title: 'x', file: 'out/page.html' })).id).kind, 'page');
  assert.equal(line((await put({ title: 'x', file: 'drawing.json' })).id).kind, 'drawing');
  await assert.rejects(put({ title: 'x', file: `${home}/store.db.html` }), /outside the project/);
  await assert.rejects(put({ title: 'x', file: '../store.html' }), /outside the project/);
  await assert.rejects(put({ title: 'x', file: 'gone.html' }), /no file "gone.html"/);
  await assert.rejects(put({ title: 'x', file: 'notes.txt' }), /is a page/);
  // As text, because some providers cannot send an object where none was announced.
  assert.equal(line((await put({ title: 'x', drawing: '["a"]', data: '{"b": 1}' })).id).kind, 'drawing');
  await assert.rejects(put({ title: 'x', drawing: '{"text": ' }), /no whole JSON/);
});

test('what is wrong is left out and named, and the rest is shown; the agent sends that piece alone', async (t) => {
  const { put, look, surfaces, line } = world(t);
  const first = await surfaces.put('a', null, { title: 'x', drawing: ['One', { chrt: [1] }, { button: 'Go', run: 'go' }], sources: { '/a': { file: '../x' }, '/b': { file: 'b.json' } } });
  assert.equal(first.ok, false);
  assert.match(first.text, /^\{"surface":"\w{12}","version":1\}\nShown, but this was left out:\n- /);
  for (const what of [/\/1: there is no part "chrt"/, /runs "go", but there is no such action or source; there are \/b/, /"\.\.\/x" is outside the project/]) assert.match(first.text, what);
  const { surface } = JSON.parse(first.text.split('\n')[0]!);
  assert.equal(surfaceIn(first.text), surface, 'the chat shows it by these words');
  const second = await put({ surface, drawing: { '/1': { chart: [1] } }, actions: { go: 'true' } });
  assert.doesNotMatch(second.text, /left out/);
  const screen = look(surface);
  await until(() => screen.frames.length > 0);
  assert.deepEqual((screen.frame.body as any).parts.components.map((one: any) => one.component), ['Text', 'Chart', 'Text', 'Button', 'Column']);
  await assert.rejects(put({ surface, drawing: { graph: 1 } }), /no part "graph"/);
  assert.equal(line(surface).version, 2, 'where nothing is left, what stood there stays');
});

/** What the runner tells of an agent that writes: a piece at a time. */
function writer({ surfaces }: Pick<ReturnType<typeof world>, 'surfaces'>, itemId = 'call-1', chatId = 'a') {
  let at = 0;
  return {
    piece(add: string) {
      surfaces.heard(chatId, { type: 'writing', itemId, tool: 'surface_put', at, add });
      at += add.length;
    },
    breaksOff: () => surfaces.heard(chatId, { type: 'writing', itemId, tool: 'surface_put', at, add: null }),
    done: () => surfaces.heard(chatId, { type: 'act', itemId, act: { kind: 'other', name: 'surface_put', input: {} }, state: 'ok' }),
  };
}

test('while it is written its whole pieces are seen, and nothing of it is kept', async (t) => {
  const its = world(t);
  const { put, look, surfaces, store } = its;
  const told: string[][] = [];
  surfaces.onGrowing((ids) => void told.push(ids));
  const text = JSON.stringify({ title: 'Bench', data: { ms: 3 }, drawing: ['Now {/ms}', { gauge: 1 }, 'Last'] });
  const write = writer(its);
  write.piece(text.slice(0, 12));
  write.piece(text.slice(12, 33));
  await until(() => surfaces.growingLines().length > 0);
  const [{ id, title, kind, chatId, beingMadeIn }] = surfaces.growingLines() as [ReturnType<typeof surfaces.growingLines>[number]];
  assert.deepEqual([title, kind, chatId, beingMadeIn, told], ['Bench', 'drawing', 'a', 'call-1', [[id]]]);
  const screen = look(id);
  await until(() => screen.frames.length > 0);
  const partsOf = () => screen.frame.body!.kind === 'drawing' && (screen.frame.body!.parts as { components: { component: string }[]; hasRest: boolean });
  assert.deepEqual([screen.frame.version, partsOf()], [0, { ...partsOf(), hasRest: true, components: [{ id: 'root', component: 'Column', children: [] }] }]);
  write.piece(text.slice(33, -4));
  await until(() => screen.data.ms === 3 && JSON.stringify(partsOf()).includes('gauge'));
  const frames = screen.frames.length;
  assert.equal(JSON.stringify(partsOf()).includes('Las'), false, 'what is broken says so in its place, what is not whole waits');
  assert.equal(store.surfaces.lines().length, 0);

  assert.equal((await put(JSON.parse(text))).id, id, 'the screen that follows it has the right one');
  assert.deepEqual(surfaces.growingLines(), []);
  await until(() => screen.frame.version === 1);
  assert.equal(screen.frames.length, frames + 1, 'the finished one comes at once, and whole');
  assert.ok(JSON.stringify(partsOf()).includes('Last'));
  write.done();
});

test('a change to one that stands there is seen when it is whole', async (t) => {
  const its = world(t);
  const { put, look, surfaces } = its;
  const { id } = await put({ title: 'Bench', drawing: 'One' });
  const screen = look(id);
  await until(() => screen.frames.length === 1);
  const [change, other] = [writer(its, 'call-2'), writer(its, 'call-3')];
  const given = { surface: id, drawing: ['Two', 'Three'] };
  change.piece(JSON.stringify(given).slice(0, -4));
  other.piece(JSON.stringify({ title: 'Other', drawing: ['x', 'y'] }));
  await until(() => surfaces.growingLines().length === 1);
  const otherId = surfaces.growingLines()[0]!.id;
  await put(given);
  await until(() => screen.frame.version === 2);
  assert.equal(screen.frames.length, 2);
  assert.deepEqual(surfaces.growingLines().map((line) => line.id), [otherId], 'the other one goes on');
});

test('what is wrong in what is being written ends nothing but its own show', async (t) => {
  const its = world(t);
  const [wrong, good] = [writer(its, 'wrong'), writer(its, 'good')];
  wrong.piece(JSON.stringify({ title: 'Wrong', data: { '/': 1 }, drawing: ['a', 'b'] }));
  good.piece(JSON.stringify({ title: 'Good', drawing: ['a', 'b'] }));
  await until(() => its.surfaces.growingLines().length === 1);
  assert.equal(its.surfaces.growingLines()[0]!.title, 'Good');
});

test('a page is seen from its height on, and without its scripts', async (t) => {
  const its = world(t);
  const { look, surfaces, store } = its;
  const write = writer(its);
  const text = JSON.stringify({ title: 'Page', page: { height: 300, waiting: ['Soon'], style: 'b{}', body: '<b>Half</b><script>go()</script><i>Rest</i>' } });
  const [toStyle, toHalf] = [text.indexOf('"style"') + 9, text.indexOf('<i>')];
  write.piece(text.slice(0, toStyle));
  await until(() => surfaces.growingLines().length > 0);
  const screen = look(surfaces.growingLines()[0]!.id);
  await until(() => screen.frames.length > 0);
  assert.deepEqual(screen.frame.body, { kind: 'page', height: 300, waiting: ['Soon'], address: '' });
  write.piece(text.slice(toStyle, toHalf));
  await until(() => (screen.frame.body as { address: string }).address !== '');
  const { page, isGrowing } = surfaces.page((screen.frame.body as { address: string }).address.split('/').at(-1)!, 'd')!;
  assert.deepEqual([page, isGrowing], [{ height: 300, waiting: ['Soon'], style: 'b{}', body: '<b>Half</b>' }, true]);
  write.breaksOff();
  assert.deepEqual([surfaces.growingLines(), store.surfaces.lines()], [[], []]);
});

test('two that are written side by side each become their own, and what comes late shows nothing', async (t) => {
  const its = world(t);
  const { put, surfaces, store } = its;
  const [one, other] = [writer(its, 'one'), writer(its, 'other')];
  const texts = ['One', 'Other'].map((title) => JSON.stringify({ title, drawing: `This is ${title}` }));
  one.piece(texts[0]!);
  other.piece(texts[1]!);
  await until(() => surfaces.growingLines().length === 2);
  const idOf = (title: string) => surfaces.growingLines().find((line) => line.title === title)!.id;
  const ids = [idOf('One'), idOf('Other')];
  assert.equal((await put(JSON.parse(texts[1]!))).id, ids[1]);
  assert.equal((await put(JSON.parse(texts[0]!))).id, ids[0]);

  // Its call was faster than its last pieces; one had a hole; one never came to its end.
  one.piece(' ');
  const [late, holed, lost] = [writer(its, 'late'), writer(its, 'holed'), writer(its, 'lost')];
  late.piece(texts[0]!.slice(0, 9));
  assert.notEqual((await put({ title: 'New', drawing: 'x' })).id, ids[0]);
  late.piece(texts[0]!.slice(9));
  surfaces.heard('a', { type: 'writing', itemId: 'holed', tool: 'surface_put', at: 50, add: texts[0]! });
  holed.piece(texts[0]!);
  lost.piece(texts[0]!);
  await until(() => surfaces.growingLines().length === 1);
  surfaces.heard('a', { type: 'turn-over', turnId: 't', how: 'stopped' });
  assert.deepEqual(surfaces.growingLines(), []);
  assert.equal(store.surfaces.lines().length, 3);
});

test('a page can come in fields, and one of them again alone', async (t) => {
  const { put, look, surfaces } = world(t);
  const { id } = await put({ title: 'x', page: { height: 200, style: 'b{}', body: '<b>x</b>', script: 'go()' } });
  const answer = await surfaces.put('a', null, { surface: id, page: { script: 'stop()', colour: 1, height: 9 } });
  assert.match(answer.text, /no "colour" in a page; there are height, waiting, style, body, script[^]*\/height has to be a number of pixels/);
  const screen = look(id);
  await until(() => screen.frames.length > 0);
  const { address, height } = screen.frame.body as any;
  const served = asServed(surfaces.page(address.split('/').at(-1), 'd')!.page).html;
  assert.ok(served.startsWith('<!doctype html><script>'));
  assert.match(served, /<style>b\{\}<\/style><b>x<\/b><script>delete this\.\w+;[^<]*;stop\(\)<\/script>$/);
  assert.equal(height, 200);
  assert.equal(surfaces.page(address.split('/').at(-1), 'another'), null);
  await assert.rejects(put({ surface: id, page: 5 }), /HTML as text, or/);
});

test('pictures are kept as they were, and one that cannot be shown is named', async (t) => {
  const { put, write, look, surfaces, home } = world(t);
  write('a.png', 'first');
  const { id } = await put({ title: 'x', drawing: { compare: ['a.png', 'a.png'] } });
  write('a.png', 'second');
  const screen = look(id);
  await until(() => screen.frames.length > 0);
  const [, name] = JSON.stringify(screen.frame.body).match(new RegExp(`/api/surfaces/${id}/files/([a-z0-9]{12}\\.png)`))!;
  assert.equal(surfaces.picture(id, name!)!.bytes.toString(), 'first');
  assert.equal(surfaces.picture(id, '../../store.db'), null);
  write('b.png', 'b');
  const twice = await put({ title: 'x', drawing: { picture: 'b.png' } });
  await put({ surface: twice.id, drawing: ['b', { picture: 'b.png' }] });
  assert.equal(readdirSync(path.join(home, 'files', twice.id)).length, 1, 'the same picture is kept once');
  const { text } = await put({ title: 'x', drawing: ['Shown', { picture: 'gone.png' }, { picture: 'https://example.com/a.png' }, { picture: '../a.png' }, { picture: 'a.png' }] });
  for (const what of [/no picture "gone.png"/, /from the network/, /outside the project/]) assert.match(text, what);
  assert.equal(text.match(/^- /gm)!.length, 3);
});
