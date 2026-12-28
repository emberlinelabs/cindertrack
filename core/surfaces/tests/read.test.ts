import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

import { ourSkills } from '../../skills/shelf.ts';
import { readPlain } from '../catalog.ts';
import { lookInto, mend, readDrawing, toScreen } from '../read.ts';

const byId = (given: unknown): Record<string, any> => Object.fromEntries(readDrawing(given).components.map(({ id, component, ...its }) => [id, { component, ...its }]));

test('a text is a text, a list a column, and each has the same id as long as it stands in the same place', () => {
  assert.deepEqual(byId(['# Hello', { row: ['a', 'b'] }]), {
    root: { component: 'Column', children: ['root_1', 'root_2'] },
    root_1: { component: 'Text', text: '# Hello' },
    root_2: { component: 'Row', children: ['root_2_1', 'root_2_2'] },
    root_2_1: { component: 'Text', text: 'a' },
    root_2_2: { component: 'Text', text: 'b' },
  });
});

test('places in the data are named in braces, alone, within a text, and in a repeated part', () => {
  assert.deepEqual(byId('{/ms}').root.text, { '@path': '/ms' });
  assert.deepEqual(byId('Took {/ms} ms, not ${x}').root.text, { '@call': 'formatString', args: { value: 'Took ${/ms} ms, not \\${x}' } });
  assert.equal(byId({ code: 'const {/a} = b' }).root.text, 'const {/a} = b', 'code is left alone');
  const list = byId({ row: { card: '{./name}' }, each: '/people' });
  assert.deepEqual(list.root.children, { path: '/people', componentId: 'root_each' });
  assert.deepEqual(list.root_each_1.text, { '@path': 'name' });
});

test('every part becomes what the catalogue holds', () => {
  const all = [
    { text: 'a', small: true, tone: 'quiet' }, { picture: 'a.png', caption: 'A' }, { compare: ['a.png', { picture: 'b.png', label: 'B' }] }, { row: ['a'] }, { column: ['a'] },
    { grid: ['a'], columns: 2 }, { card: ['a'], title: 'Now {/x}' }, { tabs: { One: 'a', Two: ['b'] } }, { table: '{/rows}', columns: { ms: 'Time' }, filter: true },
    { chart: [1, 2], as: 'bar', x: 'at', y: 'ms' }, { code: 'x', language: 'ts' }, { difference: '-a\n+b' }, { log: '{/out}' }, { progress: 3, of: 5 }, { state: 'done', label: 'Built' },
    { choice: ['A', { label: 'B', value: 'b' }], at: '/c', many: true, tell: 'c' }, { field: 'Name', at: '/n', kind: 'long', hint: 'Yours' }, { slider: 'Size', at: '/s', from: 1, to: 9, step: 2 },
    { date: 'Day', at: '/d', time: true }, { button: 'Go', main: true }, { steps: ['a', { label: 'b', state: 'working' }] },
  ];
  assert.equal(all.length, 21);
  const { components, faults } = readDrawing(all);
  assert.deepEqual(faults, []);
  assert.deepEqual(readPlain({ components }).components, components, 'what comes out is taken as plain A2UI too');
  const its = byId(all);
  assert.deepEqual(its.root_18, { component: 'Slider', label: 'Size', value: { '@path': '/s' }, min: 1, max: 9, steps: 4 });
  assert.deepEqual(its.root_16.action, { event: { name: 'c', context: { c: { '@path': '/c' } } } });
});

test('a button brings all that was entered, or what it names, or runs something', () => {
  const inputs = [{ field: 'Name', at: '/form/name' }, { slider: 'Size', at: '/size' }];
  assert.deepEqual(byId([{ button: 'Send' }, ...inputs]).root_1.action, { event: { name: 'Send', context: { 'form/name': { '@path': '/form/name' }, size: { '@path': '/size' } } } });
  assert.deepEqual(byId([...inputs, { button: 'Send', tell: 'sent', with: ['/size'] }]).root_3.action, { event: { name: 'sent', context: { size: { '@path': '/size' } } } });
  assert.deepEqual(byId({ column: { button: 'Drop' }, each: '/rows' }).root_each.action, { event: { name: 'Drop', context: { item: { '@path': '.' } } } });
  assert.deepEqual(lookInto(readDrawing({ button: 'Test', run: 'test' })).runs, ['test']);
});

test('an unknown part or a wrong property is named with one sentence that says what was meant to be there', () => {
  const only = (given: unknown) => {
    const { faults } = readDrawing(['a', given]);
    assert.equal(faults.length, 1, JSON.stringify(faults));
    assert.ok(!faults[0]!.includes('\n'), 'one sentence, not a page');
    return faults[0]!;
  };
  assert.match(only({ graph: [1] }), /^\/1: there is no part "graph"; there are text, picture, .*chart/);
  assert.match(only({ card: [{ table: [], colums: ['a'] }] }), /^\/1\/card\/0: "table" does not take "colums"; it takes columns, filter, label\.$/);
  assert.match(only({ chart: [1], as: 'pie' }), /^\/1\/as has to be one of line, bar, area, points, not "pie"/);
  assert.match(only({ field: 'Name' }), /"field" needs "at", a place in the data such as "\/name"/);
  assert.match(only({ field: 'Name', at: 'name' }), /at has to be a place in the data such as "\/name", not "name"/);
  assert.match(only({ text: 'a', button: 'b' }), /text and button at once: one object is one part/);
  assert.match(only({ progress: 'half' }), /has to be a number/);
  assert.match(only({ steps: [{ label: 'a', state: 'running' }] }), /^\/1\/steps\/0\/state has to be one of queued, working/);
  assert.match(only(null), /has to be a part: a text, a list/);
  assert.match(only({ button: '{/name}' }), /goes by a fixed name; give one with "tell"/);
  assert.match(only(JSON.parse(`${'['.repeat(60)}${']'.repeat(60)}`)), /nested too deeply/);
  assert.throws(() => readDrawing({ graph: [1] }), /^Error: The drawing: there is no part "graph"/, 'where nothing is left there is nothing to show');
  assert.throws(() => readDrawing(Array.from({ length: 6000 }, () => 'a')), /more than 5000 parts/);
});

test('a broken piece never takes the drawing down: the smallest unit is left out, and sent again alone', () => {
  const written = ['Top', { row: [{ grph: [1] }, { chart: [1, 2], as: 'pie' }, { button: 'Go' }] }];
  const { components, faults } = readDrawing(written);
  const its = Object.fromEntries(components.map((one) => [one.id, one]));
  assert.equal(faults.length, 2);
  assert.deepEqual([its.root_2_1!.component, its.root_2_2!.as, its.root_2_3!.component], ['Missing', 'line', 'Button']);
  assert.deepEqual(its.root_2!.children, ['root_2_1', 'root_2_2', 'root_2_3'], 'the place is named to the person too');

  const mended = mend(written, { '/1/row/0': { chart: [1] }, '/1/row/1/as': 'bar', '/-': 'End' });
  assert.deepEqual(mended, ['Top', { row: [{ chart: [1] }, { chart: [1, 2], as: 'bar' }, { button: 'Go' }] }, 'End']);
  assert.deepEqual(readDrawing(mended).faults, []);
  assert.deepEqual(mend(written, ['New']), ['New']);
  assert.throws(() => mend(written, { '/7/row': 'x' }), /goes by numbers/);

  const theirs = { components: [{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', component: 'Txt' }] };
  assert.equal(readDrawing(theirs).components.find(({ id }) => id === 'a')!.component, 'Missing');
  assert.deepEqual(readDrawing(mend(theirs, { version: '1.0', updateComponents: { components: [{ id: 'a', component: 'Divider' }] } })).components.map(({ component }) => component), ['Column', 'Divider']);
});

test('plain A2UI 1.0 is taken as it is, as messages or as components', () => {
  const components = [{ id: 'root', component: 'Column', children: ['t'] }, { id: 't', component: 'Text', text: { '@path': '/name' } }];
  const messages = [
    { version: '1.0', createSurface: { surfaceId: 's', sendDataModel: true, dataModel: { name: 'x', 'a/b': 1 } } },
    { version: '1.0', updateComponents: { surfaceId: 's', components } },
    { version: '1.0', updateDataModel: { surfaceId: 's', path: '/name', value: 'y' } },
  ];
  assert.deepEqual(readDrawing(messages), { components, data: [['/name', 'x'], ['/a~1b', 1], ['/name', 'y']], faults: [] });
  for (const same of [{ components }, components]) assert.deepEqual(readDrawing(same).components, components);

  const fault = (its: object) => {
    const { faults } = readDrawing({ components: [{ id: 'root', component: 'Column', children: ['a'] }, { id: 'a', ...its }] });
    assert.equal(faults.length, 1, JSON.stringify(faults));
    return faults[0]!;
  };
  assert.match(fault({ component: 'Texst', text: 'a' }), /no component "Texst"; there are Text, /);
  assert.match(fault({ component: 'Text' }), /Text needs "text"/);
  assert.match(fault({ component: 'Text', text: 'a', size: 3 }), /Text takes text, variant, tone, not "size"/);
  assert.match(fault({ component: 'Text', text: { '@pth': '/a' } }), /"@pth" is no word of A2UI 1\.0/);
  assert.match(fault({ component: 'Text', text: { path: '/a' } }), /bound to the data with {"@path": "\/a"}/, 'the older form');
  assert.match(fault({ component: 'Column', children: ['gone'] }), /names "gone", but there is no component/);
  assert.match(fault({ component: 'Card', child: 'root' }), /holds "root", which holds it/);
  assert.throws(() => readDrawing({ components: [{ id: 'a', component: 'Divider' }] }), /has to have the id "root"/);
  assert.throws(() => readDrawing({ createSurface: { components, catalogId: 'https://example.com/other' } }), /catalogue .* is not known/);
  assert.throws(() => readDrawing({ version: '0.9', components }), /has to be "1\.0", not "0\.9"/);
});

test('a picture stands at the address of its copy, and what a table shows too is no list for charts alone', () => {
  const drawing = readDrawing([{ picture: 'a.png' }, { compare: ['a.png', 'b.png'] }, { chart: '{/ms}', x: 'at' }, { chart: '{/rows}' }, { table: '{/rows}' }, { slider: 'S', at: '/s', tell: 'size' }]);
  const { pictures, charts, moves } = lookInto(drawing);
  assert.deepEqual([pictures, charts, moves], [['a.png', 'b.png'], [{ path: '/ms', x: 'at' }], ['size']]);
  const missing = toScreen(drawing, () => undefined).components;
  assert.deepEqual([missing.find(({ component }) => component === 'Missing')!.text, missing.find(({ items }) => items)!.items], ['a.png', [{ url: undefined, missing: 'a.png' }, { url: undefined, missing: 'b.png' }]]);
  const { components } = toScreen(drawing, (name) => `/kept/${name}`);
  assert.deepEqual(components.filter(({ url, items }) => url || items).map(({ url, items }) => url ?? items), ['/kept/a.png', [{ url: '/kept/a.png' }, { url: '/kept/b.png' }]]);
});

test('a terminal in a screen has to be named: another chat may have one too', () => {
  assert.match(readDrawing([{ text: 'Here' }, { panel: 'terminal' }]).faults[0]!, /path/);
  assert.deepEqual(readDrawing({ panel: 'browser' }).faults, []);
});

test('every example in the skill can be drawn', () => {
  const text = readFileSync(path.join(ourSkills, 'draw/SKILL.md'), 'utf8');
  const examples = [...text.slice(text.indexOf('## Examples'), text.indexOf('## A page')).matchAll(/`([[{].*?[\]}])`/g)].map(([, json]) => JSON.parse(json!));
  assert.equal(examples.length, 6);
  for (const one of examples) assert.deepEqual(readDrawing(one.drawing ?? one).faults, []);
  // Each part and each of its words is told, so nothing has to be guessed.
  for (const part of ['text', 'picture', 'compare', 'code', 'difference', 'log', 'panel', 'row', 'column', 'grid', 'card', 'tabs', 'table', 'chart', 'progress', 'state', 'steps', 'choice', 'field', 'slider', 'date', 'button'])
    assert.ok(text.includes(`\`${part}\``), part);
});
