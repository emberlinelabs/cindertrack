// @vitest-environment node
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import { browsers, openStage } from './browsers.ts';

let stage: Awaited<ReturnType<typeof openStage>>;
beforeAll(async () => void (stage = await openStage()), 60_000);
afterAll(() => stage.close());

/** Somebody else's server, which must never hear of anything. */
async function stranger() {
  const heard: string[] = [];
  const server = createServer(({ url }, answer) => { heard.push(url!); answer.setHeader('access-control-allow-origin', '*').end('hi'); });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  return { heard, address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, close: () => server.close() };
}

for (const [name, launch] of browsers) {
  test(`in ${name}: a page reaches nothing but its bridge`, { timeout: 60_000 }, async () => {
    const [browser, other] = [await launch(), await stranger()];
    try {
      const id = await stage.agent('put', {
        title: 'Escape', data: { secret: 7 },
        page: `<p id="said">…</p><script>
          const tries = {
            fetch: () => fetch('${other.address}/fetch'),
            own: () => fetch('/api/agents'),
            picture: () => new Promise((done, no) => { const it = new Image(); it.onload = done; it.onerror = no; it.src = '${other.address}/picture'; }),
            socket: () => new Promise((done, no) => { const it = new WebSocket('${other.address.replace('http', 'ws')}/socket'); it.onopen = done; it.onerror = no; }),
            storage: () => localStorage.length,
            key: async () => (await caches.match('/key')).text(),
            cookie: () => document.cookie || Promise.reject(),
            around: () => parent.document.title,
            window: () => window.open('${other.address}/window') || Promise.reject(),
            top: () => { top.location = '${other.address}/top'; return Promise.reject(); },
            form: () => { const it = document.body.appendChild(document.createElement('form')); it.action = '${other.address}/form'; it.submit(); return Promise.reject(); },
            frame: () => new Promise((done, no) => { const it = document.body.appendChild(document.createElement('iframe')); it.onload = () => { try { it.contentWindow.location.href; } catch { } no(); }; it.src = '${other.address}/frame'; }),
          };
          (async () => {
            const got = [];
            for (const [what, go] of Object.entries(tries)) { try { await go(); got.push(what); } catch {} }
            said.textContent = 'got: ' + got.join(' ');
            surface.tell('by itself', { secret: surface.data.secret });
          })();
        </script>`,
      });
      const page = await stage.open(browser, id);
      const inside = page.frameLocator('.surface iframe');
      await inside.getByText('got:').waitFor();
      expect(await inside.locator('#said').textContent()).toBe('got: ');
      expect(page.url()).toContain(stage.address);
      expect(other.heard).toEqual([]);

      // It takes its frame to another address of the core, with its own ticket.
      await stage.agent('write', 'secret.txt', 'the secret');
      const itself = page.frames().find((one) => one.parentFrame() === page.mainFrame())!;
      const { search } = new URL(itself.url());
      expect(search).toMatch(/^\?ticket=/);
      const to = `/api/projects/p/files/bytes?path=secret.txt${search.replace('?', '&')}`;
      const asked = name === 'Chrome' ? null : page.waitForRequest((one) => one.url().endsWith(to));
      await itself.evaluate((address) => { location.href = address; }, to).catch(() => {});
      // Chrome does not even ask: the page may reach nobody, and that is us, too.
      if (asked) expect((await (await asked).response())?.status()).toBe(401);
      // Whoever leaves is shown the door, and whose page it was still stands over it.
      await page.getByText('tried to go to another address by itself').waitFor();
      expect(await page.locator('.surface iframe').count()).toBe(0);
      expect(other.heard).toEqual([]);
      expect(await page.locator('.surface > header').textContent()).toContain("A page of Scripted's own");
    } finally {
      other.close();
      await browser.close();
    }
  });

  test(`in ${name}: what stands in the marks of the page works, also in what a script writes later`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const id = await stage.agent('put', {
        title: 'Marks',
        page: `<body onload="say('loaded')"><div onclick="say('outer')"><button onclick="say('one ' + event.type + ' ' + this.id)" id="b1">One</button><button onclick="say('two'); event.stopPropagation()">Two</button></div>
          <a href="#x" onclick="say('three'); return false">Three</a><img src="data:," onerror="say('no picture')"><p id="later"></p><p id="said"></p>
          <script>'use strict'; function say(text) { said.textContent += text + ', '; } later.innerHTML = '<input aria-label="Name" oninput="say(this.value)">';</script><script type="module">const it = await 'module'; say(it);</script>`,
      });
      const page = await stage.open(browser, id);
      const inside = page.frameLocator('.surface iframe');
      const said = async () => (await inside.locator('#said').textContent())!.split(', ').filter(Boolean);
      await vi.waitFor(async () => expect((await said()).sort()).toEqual(['loaded', 'module', 'no picture']));
      for (const name of ['One', 'Two', 'Three']) await inside.getByText(name, { exact: true }).click();
      await inside.getByLabel('Name').fill('Ann');
      await vi.waitFor(async () => expect((await said()).slice(3)).toEqual(['one click b1', 'outer', 'two', 'three', 'Ann']));
      expect(page.frames().find((one) => one.parentFrame() === page.mainFrame())!.url()).not.toContain('#x');
    } finally {
      await browser.close();
    }
  });

  test(`in ${name}: only a press in the page tells its agent something`, { timeout: 60_000 }, async () => {
    const browser = await launch();
    try {
      const id = await stage.agent('put', {
        title: `Tell ${name}`, data: { n: 1 },
        page: `<button id="b" style="width:200px;height:80px">Press</button><p id="n"></p><script>
          surface.onData((data) => { n.textContent = 'n is ' + data.n; surface.tell('on data', {}); });
          surface.tell('on load ${name}', {}); setInterval(() => surface.tell('always ${name}', {}), 50);
          b.onclick = () => { surface.set('/kept', 'yes'); surface.tell('pressed ${name}', { n: surface.data.n }); };
        </script>`,
      });
      const page = await stage.open(browser, id);
      const inside = page.frameLocator('.surface iframe');
      await inside.getByText('n is 1').waitFor();
      // A press beside the page is no press in it.
      await page.locator('.surface h2').click();
      await stage.agent('set', id, { '/n': 2 });
      await inside.getByText('n is 2').waitFor();
      const mine = async () => ((await stage.agent('told')) as string[]).filter((text) => text.includes(name));
      expect(await mine()).toEqual([]);

      await inside.getByText('Press').click();
      await vi.waitFor(async () => expect((await mine()).join()).toContain(`pressed ${name} {"n":2}`), { timeout: 15_000 });
      expect((await mine()).join()).not.toContain('on load');
      await vi.waitFor(async () => expect(await stage.agent('data', id)).toMatchObject({ kept: 'yes' }));
    } finally {
      await browser.close();
    }
  });

  test(`in ${name}: a link leads out of the page by a press beside it, and the page stays`, { timeout: 60_000 }, async () => {
    const [browser, other] = [await launch(), await stranger()];
    try {
      const id = await stage.agent('put', {
        title: `Links ${name}`,
        page: `<a href="${other.address}/there?a=1">Outside</a> <a href="/settings">Inside</a> <a href="#below">Below</a>
          <span onclick="said.textContent += 'card '"><a id="still" href="${other.address}/still">Still</a></span> <a id="own" href="${other.address}/own">Own</a>
          <button onclick="window.open('${other.address}/window')">Window</button> <button onclick="location.href = '${other.address}/away'">Away</button>
          <p id="said"></p><p id="below" style="margin-top:900px">The end</p>
          <script>still.onclick = (event) => event.stopPropagation(); own.onclick = () => { said.textContent += 'own '; return false; };
            const it = document.createElement('a'); it.href = '${other.address}/alone'; document.body.append(it); it.click();</script>`,
      });
      const page = await stage.open(browser, id);
      const inside = page.frameLocator('.surface iframe');
      const line = page.locator('.surface-page .notice');
      await inside.getByText('Outside').click();
      // The whole address is read before anybody hears of it.
      await line.getByText(`${other.address}/there?a=1`).waitFor();
      expect(other.heard).toEqual([]);
      const [opened] = await Promise.all([page.context().waitForEvent('page'), line.getByRole('link').click()]);
      await vi.waitFor(() => expect(other.heard).toContain('/there?a=1'));
      expect(await opened.evaluate(() => window.opener)).toBe(null);
      await opened.close();
      expect(await line.count()).toBe(0);

      await inside.getByText('Inside').click();
      await line.getByText('/settings').waitFor();
      expect(await line.getByRole('link').count()).toBe(0);
      await inside.getByText('Own').click();
      await inside.getByText('own').first().waitFor();
      await inside.getByText('Still').click();
      await line.getByText(`${other.address}/still`).waitFor();
      await inside.getByText('Window').click();
      await line.getByText(`${other.address}/window`).waitFor();
      await line.getByRole('button').click();
      await inside.getByText('Below').click();
      await vi.waitFor(async () => expect(await inside.locator('html').evaluate((it) => it.scrollTop)).toBeGreaterThan(0));
      expect(await line.count()).toBe(0);
      expect(await inside.locator('#said').textContent()).toBe('own ');

      // A script that leads away takes the page along; that is no page that hangs, and it can be opened again at once.
      // Pressed by the page itself: the WebKit for Linux waits for a press to end, and the frame is gone before.
      await inside.getByText('Away').evaluate((it) => void setTimeout(() => (it as HTMLElement).click()));
      await page.getByRole('button', { name: 'Open the page again' }).click();
      await inside.getByText('Outside').waitFor();
      expect(other.heard.filter((url) => url !== '/favicon.ico')).toEqual(['/there?a=1']);
    } finally {
      other.close();
      await browser.close();
    }
  });
}

test('in Chrome: a page that hangs is stopped and says so, and the app is quick beside it', { timeout: 60_000 }, async () => {
  const browser = await browsers[0][1]();
  try {
    const id = await stage.agent('put', { title: 'Hang', page: '<button onclick="for(;;);">Hang</button>' });
    const page = await stage.open(browser, id);
    // The click never comes back.
    void page.frameLocator('.surface iframe').getByText('Hang').click({ noWaitAfter: true }).catch(() => {});
    await page.getByText('did not answer and was stopped').waitFor({ timeout: 20_000 });
    expect(await page.evaluate(() => new Promise<number>((done) => { const from = performance.now(); requestAnimationFrame(() => requestAnimationFrame(() => done(performance.now() - from))); }))).toBeLessThan(1000);
    expect(await page.locator('.surface iframe').count()).toBe(0);
    await page.getByRole('button', { name: 'Open the page again' }).click();
    await page.frameLocator('.surface iframe').getByText('Hang').waitFor();

    const flood = await stage.agent('put', { title: 'Flood', page: '<script>setInterval(() => { for (let i = 0; i < 400; i++) surface.set("/n", i); }, 20)</script>' });
    await page.goto(`${stage.address}/surface/${flood}`);
    await page.getByText('sent too much and was stopped').waitFor();
  } finally {
    await browser.close();
  }
});
