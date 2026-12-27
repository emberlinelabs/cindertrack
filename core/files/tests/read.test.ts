import assert from 'node:assert/strict';
import { appendFileSync, chmodSync, readFileSync, truncateSync, writeFileSync } from 'node:fs';
import type { Readable } from 'node:stream';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { encode } from '../encoding.ts';
import { openFile, sendFile } from '../read.ts';
import { openProject, refused } from './help.ts';

async function reader(t: TestContext, files: Record<string, string>) {
  const project = openProject(t, files);
  const room = await project.places.room(project.folder);
  const at = (name: string) => project.places.at(room, name);
  return {
    ...project,
    at,
    open: async (name: string, from?: Parameters<typeof openFile>[2]) => openFile(project.places, await at(name), from),
    send: async (name: string, headers: Record<string, string> = {}, download = false) => {
      const { status = 200, headers: given = {}, body } = await sendFile(project.places, await at(name), headers, download);
      return { status, headers: given, body: body ? Buffer.concat(await (body as Readable).toArray()) : null };
    },
  };
}

test('a text comes whole, with its coding, its line ends and its missing last line break, and goes back byte for byte', async (t) => {
  const { open, folder } = await reader(t, {});
  const bytes: Record<string, [Buffer, string, string]> = {
    plain: [Buffer.from('né\ntwo'), 'utf-8', 'né\ntwo'],
    windows: [Buffer.from('a\r\nb\r\n'), 'utf-8', 'a\r\nb\r\n'],
    mixed: [Buffer.from('a\r\nb\nc\r'), 'utf-8', 'a\r\nb\nc\r'],
    marked: [Buffer.from('\ufeffa\n'), 'utf-8-bom', 'a\n'],
    little: [Buffer.from('\ufeff€\r\n', 'utf16le'), 'utf-16le', '€\r\n'],
    big: [Buffer.from('\ufeff€\n', 'utf16le').swap16(), 'utf-16be', '€\n'],
    empty: [Buffer.alloc(0), 'utf-8', ''],
  };
  for (const [name, [data, encoding, text]] of Object.entries(bytes)) {
    writeFileSync(path.join(folder, name), data);
    const file = await open(name);
    assert.ok(file.kind === 'text');
    assert.deepEqual([file.encoding, file.text, file.mayWrite, file.version?.size, file.part], [encoding, text, true, data.length, null], name);
    assert.deepEqual(encode(file.text, file.encoding as 'utf-8'), data, name);
  }
});

test('what is not UTF-8 is shown as well as can be guessed and cannot be written; what holds a zero is no text', async (t) => {
  const { open, folder } = await reader(t, {});
  writeFileSync(path.join(folder, 'old.txt'), Buffer.from('caf\xe9', 'latin1'));
  writeFileSync(path.join(folder, 'odd16'), Buffer.from([0xff, 0xfe, 0x00, 0xd8]));
  writeFileSync(path.join(folder, 'data.txt'), 'abc\0def');
  const old = await open('old.txt');
  assert.ok(old.kind === 'text');
  assert.deepEqual([old.text, old.encoding, old.mayWrite], ['café', 'unknown', false]);
  const odd = await open('odd16');
  assert.ok(odd.kind === 'text' && !odd.mayWrite, 'a broken half of a letter could not be written back');
  assert.deepEqual([(await open('data.txt')).kind, (await open('data.txt')).size], ['other', 7]);
});

test('kinds by name: pictures, sound, film, PDF; an SVG has its source too', async (t) => {
  const { open } = await reader(t, { 'a.PNG': 'x', 'a.svg': '<svg/>', 'a.mp3': 'x', 'a.mp4': 'x', 'a.pdf': '%PDF-1.7', 'false.pdf': '<script>', 'a.html': '<p>' });
  const kinds = await Promise.all(['a.PNG', 'a.svg', 'a.mp3', 'a.mp4', 'a.pdf', 'false.pdf', 'a.html'].map(async (name) => (await open(name)).kind));
  assert.deepEqual(kinds, ['picture', 'picture', 'sound', 'film', 'pdf', 'text', 'text']);
  const svg = await open('a.svg');
  assert.equal('source' in svg && svg.source?.text, '<svg/>');
});

test('a file for reading only says so', { skip: process.platform === 'win32' || process.getuid!() === 0 }, async (t) => {
  const { open, folder, put, top } = await reader(t, { a: 'x' });
  chmodSync(path.join(folder, 'a'), 0o444);
  const file = await open('a');
  assert.ok(file.kind === 'text' && !file.mayWrite);
  put('tmp/log', 'x');
  const outside = await open(path.join(top, 'tmp/log'));
  assert.ok(outside.kind === 'text' && !outside.mayWrite && outside.outside);
});

test('a large text comes in pieces of whole lines, from any line, and all of it once', async (t) => {
  const lines = Array.from({ length: 400_000 }, (_, n) => `línea ${n + 1} ${'.'.repeat(n % 20)}`);
  const { open, folder } = await reader(t, {});
  writeFileSync(path.join(folder, 'large'), lines.join('\n'));
  let text = '';
  let next: { line: number; at: number } | null = { line: 1, at: 0 };
  while (next) {
    const file = await open('large', next);
    assert.ok(file.kind === 'text' && file.part && !file.mayWrite && file.version === null);
    assert.ok(file.text.startsWith(`línea ${file.part.line} `));
    text += file.text;
    next = file.part.next;
  }
  assert.equal(text, lines.join('\n'));
  for (const [asked, given] of [[250_000, 250_000], [400_000, 400_000], [999_999_999, 400_000]] as const) {
    const file = await open('large', { line: asked });
    assert.ok(file.kind === 'text');
    assert.equal(file.part?.line, given);
    assert.ok(file.text.startsWith(`línea ${given} `), String(asked));
  }
  assert.ok((await open('large')).kind === 'text', 'without a wish it begins at the first line');
});

test('one endless line is cut between letters', async (t) => {
  const whole = '🙂€'.repeat(900_000);
  const { open } = await reader(t, { line: whole });
  let text = '';
  let next: { line: number; at: number } | null = { line: 1, at: 0 };
  while (next) {
    const file = await open('line', next);
    assert.ok(file.kind === 'text' && file.part);
    assert.equal(file.part.line, 1);
    text += file.text;
    next = file.part.next;
  }
  assert.ok(text === whole);
});

test('a file that grows or shrinks while it is read: what was there at first, and the version tells the next save', async (t) => {
  const { open, send, at, places, folder } = await reader(t, { log: 'a'.repeat(3_000_000) });
  const file = path.join(folder, 'log');
  let growing = true;
  const grow = (async () => {
    // Little at a time: on a slow computer it would else outgrow what is read whole.
    while (growing) {
      appendFileSync(file, 'b'.repeat(100));
      await new Promise((resolve) => setImmediate(resolve));
    }
  })();
  const read = await open('log');
  assert.ok(read.kind === 'text');
  assert.equal(Buffer.byteLength(read.text), read.version?.size);
  const sent = await send('log');
  assert.equal(sent.body?.length, sent.headers['content-length']);
  growing = false;
  await grow;

  const { body } = await sendFile(places, await at('log'), {}, false);
  truncateSync(file, 10);
  await assert.rejects((body as Readable).toArray(), 'less than was promised is an error, not an end');
});

test('bytes: whole, a range, not again when unchanged, and no page of ours', async (t) => {
  const { send, folder } = await reader(t, { 'a.mp4': '0123456789', 'a.html': '<script>', 'a.svg': '<svg onload="x()"/>', 'a.pdf': '%PDF-', 'false.pdf': '<script>', 'e.png': '', 'café "x".txt': 'x' });
  const range = async (wish: string, more = {}) => {
    const { status, headers, body } = await send('a.mp4', { range: wish, ...more });
    return [status, headers['content-range'], body?.toString()];
  };
  assert.deepEqual(await range('bytes=2-4'), [206, 'bytes 2-4/10', '234']);
  assert.deepEqual(await range('bytes=7-'), [206, 'bytes 7-9/10', '789']);
  assert.deepEqual(await range('bytes=-3'), [206, 'bytes 7-9/10', '789']);
  assert.deepEqual(await range('bytes=8-99'), [206, 'bytes 8-9/10', '89']);
  assert.deepEqual(await range('bytes=10-'), [416, 'bytes */10', undefined]);
  for (const odd of ['bytes=1-2,4-5', 'bytes=x', 'bytes=-', 'bytes=5-2']) assert.deepEqual(await range(odd), [200, undefined, '0123456789'], odd);

  const whole = await send('a.mp4');
  assert.deepEqual([whole.headers['content-type'], whole.headers['accept-ranges']], ['video/mp4', 'bytes']);
  const etag = String(whole.headers.etag);
  assert.deepEqual([(await send('a.mp4', { 'if-none-match': etag })).status, (await send('a.mp4', { 'if-none-match': etag })).body], [304, null]);
  assert.equal((await range('bytes=0-1', { 'if-range': etag }))[0], 206);
  writeFileSync(path.join(folder, 'a.mp4'), 'other');
  assert.equal((await send('a.mp4', { 'if-none-match': etag })).status, 200);
  assert.equal((await range('bytes=0-1', { 'if-range': etag }))[0], 200);

  for (const name of ['a.html', 'false.pdf']) {
    const { headers } = await send(name);
    assert.deepEqual([headers['content-type'], String(headers['content-disposition']).split(';')[0]], ['application/octet-stream', 'attachment'], name);
  }
  assert.match(String((await send('a.svg')).headers['content-security-policy']), /sandbox/);
  assert.equal((await send('e.png')).body?.length, 0);
  const named = await send('café "x".txt', {}, true);
  assert.equal(named.headers['content-disposition'], `attachment; filename*=UTF-8''${encodeURIComponent('café "x".txt'.normalize('NFC'))}`);
});

test('a folder is no file', async (t) => {
  const { open } = await reader(t, { 'd/x': '' });
  await refused(open('d'), 'not-a-file');
});
