import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BrokenText, change, put, readSettings } from '../settings-text.ts';

const lines = (...some: string[]) => some.join('\n');

test('JSON: comments, order, unknown fields, indentation and trailing commas stay', () => {
  const text = lines(
    '// my servers',
    '{',
    '\t"$schema": "x", // keep',
    '\t"mcp": {',
    '\t\t/* the first */',
    '\t\t"one": { "command": ["a", "b"], "odd": 1e3 },',
    '\t\t"two": {',
    '\t\t\t"enabled": true, // for now',
    '\t\t\t"url": "http://x//y",',
    '\t\t},',
    '\t\t// the last word',
    '\t},',
    '}',
    '',
  );
  assert.deepEqual(readSettings('json', text), { $schema: 'x', mcp: { one: { command: ['a', 'b'], odd: 1000 }, two: { enabled: true, url: 'http://x//y' } } });
  assert.equal(put('json', text, ['mcp', 'two', 'enabled'], false), text.replace('true, // for now', 'false, // for now'));
  assert.equal(put('json', text, ['mcp', 'one', 'command', 2], 'c'), text.replace('"b"]', '"b", "c"]'));
  assert.equal(put('json', text, ['mcp', 'one'], undefined), text.replace('\t\t"one": { "command": ["a", "b"], "odd": 1e3 },\n', ''));
  assert.equal(put('json', text, ['mcp', 'two', 'url'], undefined), text.replace('\t\t\t"url": "http://x//y",\n', ''));
  assert.equal(
    put('json', text, ['mcp', 'three'], { url: 'z' }),
    text.replace('\t\t},\n\t\t// the last', '\t\t},\n\t\t"three": {\n\t\t\t"url": "z"\n\t\t},\n\t\t// the last'),
  );
});

test('JSON: the comma moves when the last one goes or a new one comes, also behind a comment', () => {
  const text = '{\n  "a": 1, // one\n  "b": 2 // two\n}';
  assert.equal(put('json', text, ['b'], undefined), '{\n  "a": 1 // one\n}');
  assert.equal(put('json', text, ['c'], 3), '{\n  "a": 1, // one\n  "b": 2, // two\n  "c": 3\n}');
  assert.equal(put('json', '{"a":1,"b":2}', ['b'], undefined), '{"a":1}');
  assert.equal(put('json', '{"a":1,"b":2}', ['a'], undefined), '{"b":2}');
  assert.equal(put('json', '[1, 2, 3]', [1], undefined), '[1, 3]');
  assert.equal(put('json', '{"a": "x"}', ['a'], undefined), '{}');
  assert.equal(put('json', '{\n  "a": 1\n}\n', ['a'], undefined), '{}\n');
});

test('JSON: an empty file, an empty object and one that holds only a comment take a first value', () => {
  for (const text of ['', '\n', '{}', '{ }']) assert.deepEqual(readSettings('json', put('json', text, ['a', 'b'], { c: [] })), { a: { b: { c: [] } } }, JSON.stringify(text));
  assert.equal(put('json', '{\n  // nothing yet\n}', ['a'], 1), '{\n  // nothing yet\n  "a": 1\n}');
  assert.equal(put('json', '{\n    "x": {}\n}', ['x', 'y'], { z: 1 }), '{\n    "x": {\n        "y": {\n            "z": 1\n        }\n    }\n}');
});

test('JSON: of two equal names the last counts, and both go; odd names are names', () => {
  assert.equal(put('json', '{"a": 1, "a": 2}', ['a'], 3), '{"a": 1, "a": 3}');
  assert.equal(put('json', '{"a": 1, "b": 0, "a": 2}', ['a'], undefined), '{"b": 0}');
  const text = put('json', '{"a\\"b": 1}', ['__proto__'], { x: 1 });
  assert.deepEqual(Object.keys(readSettings('json', text) as object), ['a"b', '__proto__']);
  assert.equal(put('json', '{"a\\"b": 1}', ['a"b'], 2), '{"a\\"b": 2}');
});

test('what cannot be read is refused with its line and none of its words', () => {
  const broken: ['json' | 'toml', string, number][] = [
    ['json', '{\n  "token": "sk-secret" oops\n}', 2],
    ['json', '{\n  "token": "sk-secret\n}', 2],
    ['json', '{"a": 1} x', 1],
    ['json', '{"a": sk-secret}', 1],
    ['toml', 'a = 1\ntoken = sk-secret', 2],
    ['toml', '[a\nb = 1', 1],
    ['toml', 'a = "sk-secret', 1],
    ['toml', 'a = 1\na = 2', 2],
    ['toml', '[a]\n[a]', 2],
    ['toml', 'a = {b = 1}\n[a.c]', 2],
    ['toml', 'a = 1 b = 2', 1],
  ];
  for (const [format, text, line] of broken) {
    assert.throws(
      () => readSettings(format, text),
      (error) => error instanceof BrokenText && error.line === line && !/secret|oops/.test(error.message),
      text,
    );
  }
});

const toml = lines(
  '# mine',
  'model = "m"   # the good one',
  'notify = [',
  '  "a", # first',
  '  "b",',
  ']',
  '',
  '# server one',
  '[mcp_servers.one]',
  "command = 'C:\\x'",
  'args = ["-y", "p"]',
  'env = { A = "1", "b.c" = "2" }',
  '',
  '[mcp_servers.one.tools.open]',
  'mode = "ask"',
  '',
  '[mcp_servers."t wo"]',
  'url = "https://x/#y"',
  'since = 1979-05-27T07:32:00Z',
  '',
  '# rows',
  '[[skills.config]]',
  'path = "/a"',
  'enabled = false',
  '',
  '[[skills.config]]',
  'path = "/b"',
  'enabled = false',
  '',
  '[tui]',
  'big = 1_000',
  '',
);

test('TOML: all of its ways to write are read', () => {
  assert.deepEqual(readSettings('toml', toml), {
    model: 'm',
    notify: ['a', 'b'],
    mcp_servers: {
      one: { command: 'C:\\x', args: ['-y', 'p'], env: { A: '1', 'b.c': '2' }, tools: { open: { mode: 'ask' } } },
      't wo': { url: 'https://x/#y', since: '1979-05-27T07:32:00Z' },
    },
    skills: { config: [{ path: '/a', enabled: false }, { path: '/b', enabled: false }] },
    tui: { big: 1000 },
  });
  const odd = lines('a.b . "c d" = 0x1F', 'm = """', 'one \\', '   two "quoted" \\u00e9""""', "l = '''", "it's'''", 'f = -1.5e3', 'n = [[1, 2], [{x = true}]] # end', 'e = ""', 'd = 07:32:00');
  assert.deepEqual(readSettings('toml', odd), { a: { b: { 'c d': 31 } }, m: 'one two "quoted" é"', l: "it's", f: -1500, n: [[1, 2], [{ x: true }]], e: '', d: '07:32:00' });
  assert.deepEqual(readSettings('toml', '[a.b]\nx = 1\n[a]\ny = 2\n[[c]]\n[c.d]\nz = 3\n[[c]]'), { a: { b: { x: 1 }, y: 2 }, c: [{ d: { z: 3 } }, {}] });
});

test('TOML: a value changes in its place and the rest stays', () => {
  assert.equal(put('toml', toml, ['model'], 'n'), toml.replace('"m"   #', '"n"   #'));
  assert.equal(put('toml', toml, ['mcp_servers', 'one', 'env', 'b.c'], '3'), toml.replace('"2" }', '"3" }'));
  assert.equal(put('toml', toml, ['mcp_servers', 'one', 'env', 'D'], '4'), toml.replace('"2" }', '"2", D = "4" }'));
  assert.equal(put('toml', toml, ['mcp_servers', 'one', 'env', 'A'], undefined), toml.replace('A = "1", ', ''));
  assert.equal(put('toml', toml, ['notify', 0], undefined), toml.replace('  "a", # first\n', ''));
  assert.equal(put('toml', toml, ['notify', 2], 'c'), toml.replace('  "b",\n', '  "b",\n  "c",\n'));
  assert.equal(put('toml', toml, ['mcp_servers', 'one', 'enabled'], false), toml.replace('"2" }\n', '"2" }\nenabled = false\n'));
  assert.equal(put('toml', toml, ['mcp_servers', 'one', 'args'], undefined), toml.replace('args = ["-y", "p"]\n', ''));
  assert.equal(put('toml', toml, ['fresh'], 1), toml.replace('  "b",\n]\n', '  "b",\n]\nfresh = 1\n'));
});

test('TOML: tables come and go whole, also those in rows', () => {
  const without = put('toml', toml, ['mcp_servers', 'one'], undefined);
  assert.ok(without.includes('# server one\n\n[mcp_servers."t wo"]') && !without.includes('ask'));
  const added = put('toml', toml, ['mcp_servers', 'new one'], { url: 'u', http_headers: { 'X-A': 'v' } });
  assert.ok(added.includes('07:32:00Z\n\n[mcp_servers."new one"]\nurl = "u"\nhttp_headers = { X-A = "v" }\n\n# rows'), added);
  const row = put('toml', toml, ['skills', 'config', 2], { path: '/c', enabled: false });
  assert.ok(row.includes('path = "/b"\nenabled = false\n\n[[skills.config]]\npath = "/c"\nenabled = false\n\n[tui]'), row);
  const fewer = put('toml', toml, ['skills', 'config', 0], undefined);
  assert.deepEqual((readSettings('toml', fewer) as any).skills.config, [{ path: '/b', enabled: false }]);
  assert.ok(fewer.includes('# rows\n\n[[skills.config]]\npath = "/b"'));
  assert.equal(put('toml', '', ['skills', 'config', 0], { path: '/a' }), '[[skills.config]]\npath = "/a"\n');
  assert.equal(put('toml', '', ['skills', 'disabled', 0], 'a'), '[skills]\ndisabled = ["a"]\n');
  assert.equal(put('toml', '[a.b]\nx = 1\n', ['a', 'y'], 2), '[a.b]\nx = 1\n\n[a]\ny = 2\n');
  assert.equal(put('toml', 's.a.x = 1\n[t]\n', ['s', 'a', 'y'], 2), 's.a.x = 1\ns.a.y = 2\n[t]\n');
  assert.equal(put('toml', '[t]\na = 1', ['t', 'b'], 2), '[t]\na = 1\nb = 2');
});

test('TOML: every text comes back as it was, whatever it holds', () => {
  for (const value of ['', 'a\nb', '\n"""x\\"', "'''", '\u007f\u0001\t', 'C:\\new', '"', 'a"""', '# no', 'é😀'])
    assert.deepEqual(readSettings('toml', put('toml', 'z = 1\n', ['k ey'], value)), { z: 1, 'k ey': value }, JSON.stringify(value));
  for (const value of [0, -3, 1.5, 1e21, true, [], [1, ['a']], { a: { 'b c': [] } }]) assert.deepEqual(readSettings('toml', put('toml', '', ['v'], value)), { v: value });
});

test('of a whole new value only what is different is written', () => {
  const text = '{\n  "a": {\n    "x": 1, // one\n    "y": [1, 2] /* two */\n  }\n}';
  assert.equal(change('json', text, ['a'], { x: 1, y: [1, 2] }), text);
  assert.equal(change('json', text, ['a'], { x: 1, y: [1, 3] }), text.replace('2]', '3]'));
  assert.equal(change('json', text, ['a'], { x: 1, y: [1, 2, 3] }), text.replace('2]', '2, 3]'));
  assert.equal(change('json', text, ['a'], { x: 2 }), '{\n  "a": {\n    "x": 2 // one\n  }\n}');
  assert.equal(change('toml', toml, ['mcp_servers', 'one', 'env'], { A: '1', 'b.c': '5' }), toml.replace('"2" }', '"5" }'));
});
