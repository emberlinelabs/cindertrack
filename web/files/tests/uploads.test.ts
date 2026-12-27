import { afterEach, expect, test, vi } from 'vitest';
import { picturesFrom } from '../page-place.tsx';
import { upload, type Uploads } from '../uploads.ts';

afterEach(() => void vi.unstubAllGlobals());

test('an upload that is answered by something before the core ends, says so, and the others go on', async () => {
  vi.stubGlobal('fetch', async () => Response.json({ upload: 1000 }));
  vi.stubGlobal('XMLHttpRequest', class extends EventTarget {
    upload = {};
    status = 0;
    responseText = '';
    where = '';
    open(_: string, where: string) { this.where = where; }
    setRequestHeader() {}
    send() {
      const isLarge = this.where.includes('large');
      Object.assign(this, isLarge ? { status: 413, responseText: '<html>Request Entity Too Large</html>' } : { status: 200, responseText: '{}' });
      queueMicrotask(() => this.dispatchEvent(new Event('loadend')));
    }
  });
  const file = (name: string) => ({ path: name, file: new File(['x'], name) });
  const end = await new Promise<Uploads>((done) => upload({ projectId: 'p' }, [file('large.bin'), file('a.txt')], 'refuse', (now) => { if (!now.isRunning) done(now); }));
  expect(end).toMatchObject({ done: 1, failed: [{ path: 'large.bin', text: expect.stringContaining('413') }] });
});

test('a "%" that is only a sign in the address of a picture spoils nothing', () => {
  expect(picturesFrom('docs/a.md', '![x](100%.png) ![y](a%20b.png) ![z](../c.png)')).toBe('![x](docs/100%.png) ![y](docs/a b.png) ![z](c.png)');
});
