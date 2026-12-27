// @vitest-environment node
import { readFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';
import { chromium, webkit } from 'playwright-core';
import { expect, test } from 'vitest';
import { mostPicture } from '../../../protocol/events.ts';

const code = stripTypeScriptTypes(readFileSync(path.join(import.meta.dirname, '../smaller.ts'), 'utf8')).replace(/^import .*$/m, `const mostPicture = ${JSON.stringify(mostPicture)};`);

declare global {
  interface Window {
    smaller(file: File, isPhone: boolean): Promise<File>;
  }
}

/** What a camera writes into its pictures: held upright (6), and by whom. Where it was taken stands in the same place. */
const exif = [...Buffer.from('ffe1002c457869660000 4d4d002a00000008 0002 010f 0002 00000006 00000026 0112 0003 00000001 00060000 00000000'.replaceAll(' ', ''), 'hex'), ...Buffer.from('Apple\0')];
exif[3] = exif.length - 2;

test.each([
  ['Chrome', () => chromium.launch({ channel: 'chrome' })],
  ['WebKit', () => webkit.launch()],
])('in %s: a photo gets small, stands upright and says nothing of its camera; a screenshot is as large as a talk may hold', { timeout: 60_000 }, async (_, launch) => {
  const browser = await launch();
  try {
    const it = await browser.newPage();
    await it.setContent(`<!doctype html><script type="module">${code} window.smaller = smaller;</script>`);
    await it.waitForFunction(() => 'smaller' in window);
    const got = await it.evaluate(async (told) => {
      const drawn = async (width: number, height: number, type: string) => {
        const canvas = Object.assign(document.createElement('canvas'), { width, height });
        const sheet = canvas.getContext('2d')!;
        sheet.fillStyle = 'red';
        sheet.fillRect(0, 0, width / 2, height);
        return new Uint8Array(await (await new Promise<Blob | null>((done) => canvas.toBlob(done, type)))!.arrayBuffer());
      };
      const look = async (file: File) => {
        const picture = await createImageBitmap(file);
        return { name: file.name, type: file.type, width: picture.width, height: picture.height, text: new TextDecoder('latin1').decode(await file.arrayBuffer()) };
      };
      const camera = new Uint8Array(told);
      const withCamera = (bytes: Uint8Array<ArrayBuffer>) => new File([bytes.slice(0, 2), camera, bytes.slice(2)], 'IMG_1.HEIC.jpeg', { type: 'image/jpeg' });
      const picture = async (width: number, height: number, type = 'image/png', name = 'shot.png') => new File([await drawn(width, height, type)], name, { type });
      const photo = withCamera(await drawn(4000, 3000, 'image/jpeg'));
      const stays = async (file: File, isPhone: boolean) => (await window.smaller(file, isPhone)) === file;
      return {
        before: (await look(photo)).text.includes('Apple'), photo: await look(await window.smaller(photo, true)), atDesk: await look(await window.smaller(photo, false)),
        small: await look(await window.smaller(withCamera(await drawn(800, 600, 'image/jpeg')), true)), large: await look(await window.smaller(await picture(6600, 4400), false)), retina: await look(await window.smaller(await picture(2880, 1800), false)), phone: await look(await window.smaller(await picture(1170, 2532), true)),
        stay: [
          await stays(await picture(2000, 1400), false), await stays(await picture(2000, 1400), true), await stays(withCamera(await drawn(800, 600, 'image/jpeg')), false),
          await stays(await picture(1000, 9000), false), await stays(new File(['no picture'], 'broken.jpg', { type: 'image/jpeg' }), true), await stays(new File(['GIF89a'], 'a.gif', { type: 'image/gif' }), false),
        ],
      };
    }, exif);
    expect(got.before).toBe(true);
    expect(got.photo).toMatchObject({ name: 'IMG_1.HEIC.jpg', type: 'image/jpeg', width: 1200, height: 1600 });
    expect(got.photo.text).not.toContain('Apple');
    expect(got.atDesk).toMatchObject({ width: 1500, height: 2000 });
    // Small enough, but it says where it was taken.
    expect(got.small).toMatchObject({ width: 600, height: 800 });
    expect(got.small.text).not.toContain('Apple');
    expect(got.retina).toMatchObject({ name: 'shot.png', type: 'image/png', width: 2000, height: 1250 });
    expect(got.large).toMatchObject({ type: 'image/png', width: 2000, height: 1333 });
    expect(got.phone).toMatchObject({ type: 'image/png', width: 924, height: 2000 });
    expect(got.stay).toEqual(Array(6).fill(true));
  } finally {
    await browser.close();
  }
});
