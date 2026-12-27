import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { deflateSync } from 'node:zlib';

import { mostPicture } from '../../protocol/events.ts';
import { pictureOf } from '../pictures.ts';

const folder = mkdtempSync(path.join(os.tmpdir(), 'pictures-'));
after(() => rmSync(folder, { recursive: true, force: true }));
let count = 0;
const goes = (bytes: Buffer, mime = 'image/png') => {
  const file = path.join(folder, String(count++));
  writeFileSync(file, bytes);
  return pictureOf({ mime, path: file })?.mime ?? null;
};

const words = (...all: number[]) => Buffer.concat(all.map((one) => { const two = Buffer.alloc(2); two.writeUInt16BE(one); return two; }));
function png(width: number, height: number): Buffer {
  const part = (name: string, data: Buffer) => { const head = Buffer.alloc(8); head.writeUInt32BE(data.length); head.write(name, 4, 'latin1'); return Buffer.concat([head, data, Buffer.alloc(4)]); };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(width);
  size.writeUInt32BE(height, 4);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), part('IHDR', size), part('IDAT', deflateSync(Buffer.alloc(10))), part('IEND', Buffer.alloc(0))]);
}
/** `before`: what stands before the size, such as what a camera writes, with a small picture of the picture in it. */
const jpeg = (width: number, height: number, before = Buffer.alloc(0)) => Buffer.concat([words(0xffd8), before, words(0xffc2, 17), Buffer.from([8]), words(height, width), Buffer.alloc(20)]);
const camera = Buffer.concat([words(0xffe1, 60_002), jpeg(9000, 9000), Buffer.alloc(60_000 - jpeg(1, 1).length)]);
const gif = (width: number, height: number) => { const all = Buffer.alloc(40); all.write('GIF89a'); all.writeUInt16LE(width, 6); all.writeUInt16LE(height, 8); return all; };
function webp(way: 'VP8 ' | 'VP8L' | 'VP8X', width: number, height: number): Buffer {
  const all = Buffer.alloc(40);
  all.write('RIFF');
  all.write(`WEBP${way}`, 8);
  if (way === 'VP8 ') [all.writeUInt16LE(width, 26), all.writeUInt16LE(height, 28)];
  else if (way === 'VP8L') all.writeUInt32LE(((width - 1) | ((height - 1) << 14)) >>> 0, 21);
  else [all.writeUIntLE(width - 1, 24, 3), all.writeUIntLE(height - 1, 27, 3)];
  return all;
}

test('a picture goes into the talk up to 2,000 on its longer side, whatever kind it is', () => {
  const kinds: [string, (width: number, height: number) => Buffer][] = [
    ['image/png', png], ['image/jpeg', jpeg], ['image/jpeg', (width, height) => jpeg(width, height, camera)], ['image/gif', gif],
    ['image/webp', (...size) => webp('VP8 ', ...size)], ['image/webp', (...size) => webp('VP8L', ...size)], ['image/webp', (...size) => webp('VP8X', ...size)],
  ];
  for (const [mime, make] of kinds) {
    assert.equal(goes(make(2000, 900), mime), mime);
    assert.equal(goes(make(900, 2000), mime), mime);
    assert.equal(goes(make(2001, 900), mime), null, mime);
    assert.equal(goes(make(900, 2880), mime), null, mime);
  }
});

test('one too heavy, broken or of another kind is a file, one that is gone is said; one with a wrong name goes as what it is', () => {
  assert.equal(goes(Buffer.concat([png(10, 10), Buffer.alloc(mostPicture.bytes)])), null);
  for (const bytes of [Buffer.alloc(0), Buffer.from('png'), png(10, 10).subarray(0, 12), words(0xffd8), Buffer.concat([words(0xffd8, 0xffe1, 0), Buffer.alloc(9)]), Buffer.concat([words(0xffd8), Buffer.alloc(40, 0xff)]), Buffer.from('<svg/>')]) assert.equal(goes(bytes), null);
  assert.equal(goes(png(10, 10), 'application/octet-stream'), null);
  assert.throws(() => pictureOf({ mime: 'image/png', path: path.join(folder, 'gone') }), { code: 'ENOENT' });
  assert.equal(goes(jpeg(10, 10), 'image/png'), 'image/jpeg');
});
