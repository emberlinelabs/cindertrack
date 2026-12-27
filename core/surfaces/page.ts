import { createHash, randomBytes } from 'node:crypto';
import { Readable } from 'node:stream';

import { Refused } from '../goals/states.ts';
import type { Answered } from '../http.ts';
import { isFields } from './pointers.ts';

/**
 * An agent's own page. It stands at an address of the app itself, but `sandbox` in its header gives it an origin that is nobody's: no cookie, no
 * storage, no way to the page around it, and the rest of the policy leaves it no network. The page around it holds it there: its own policy lets
 * a frame go nowhere else. Text put into the frame (`srcdoc`) would not do, because it falls under the app's policy, which runs no script but the app's.
 *
 * No policy forbids WebRTC, and a frame the page makes for itself has everything anew. So `script-src` names only scripts that begin with
 * `first`: wherever one of them runs, the way out is taken away before the page has a word. That frame of its own is another nobody, which
 * the page cannot reach into. `tests/way-out.browser.test.ts` of the web app tries every way we know.
 */
const own = 'data: blob:';
const walls = {
  sandbox: 'allow-scripts',
  // Whatever is not named here is shut, the network among it.
  'default-src': "'none'",
  'style-src': "'unsafe-inline'",
  'img-src': own,
  'media-src': own,
  'font-src': 'data:',
  'form-action': "'none'",
  'base-uri': "'none'",
  'frame-ancestors': "'self'",
};
const policy = Object.entries(walls).map(([what, from]) => `${what} ${from}`).join('; ');
/** Only what no script can put something else in the place of: a function named `Object` would be there before the first line runs, a `this` cannot be. */
const first = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'mozRTCPeerConnection'].map((name) => `delete this.${name};`).join('');

/**
 * What a page finds as `surface`. The frame around it is spoken to with messages that carry `cindertrack: 1`:
 * out `ready`, `set {set}`, `tell {name, values}`, `run {id}`; in `data {data, actions}` and `look {tokens}`, the app's colours as CSS variables.
 * `alive` goes both ways: a page that hangs does not answer it. `lead {address}`: somebody pressed a link that goes out of the page.
 */
const bridge = `(() => {
  const around = window.parent, heard = [];
  let data = {}, actions = [], begun = false;
  const say = (message) => around.postMessage({ cindertrack: 1, ...message }, '*');
  const lead = (address) => say({ type: 'lead', address: String(address) });
  const hear = (listener) => { try { listener(data, actions); } catch (error) { console.error(error); } };
  window.surface = {
    get data() { return data; },
    get actions() { return actions; },
    onData(listener) { heard.push(listener); if (begun) hear(listener); },
    set(path, value) { say({ type: 'set', set: { [path]: value } }); },
    tell(name, values = {}) { say({ type: 'tell', name, values }); },
    run(id) { say({ type: 'run', id }); },
  };
  window.open = (address = '') => { lead(address); return null; };
  addEventListener('message', (event) => {
    if (event.source !== around || !event.data || event.data.cindertrack !== 1) return;
    if (event.data.type === 'alive') return say({ type: 'alive' });
    if (event.data.type === 'look') for (const [name, value] of Object.entries(event.data.tokens)) document.documentElement.style.setProperty(name, value);
    if (event.data.type !== 'data') return;
    ({ data, actions = [] } = event.data);
    begun = true;
    heard.forEach(hear);
  });
  say({ type: 'ready' });
})();`;

/**
 * Words in the HTML itself (`onclick="…"`) are no script that begins as it has to, so the browser leaves them out. They are run from here,
 * as soon as the page is whole.
 */
const words = `(() => {
  const run = (at, event) => {
    const words = at.getAttribute?.('on' + event.type);
    if (words && !at['on' + event.type] && new Function('event', words).call(at, event) === false) event.preventDefault();
  };
  for (const type of ${JSON.stringify('click dblclick contextmenu input change submit reset keydown keyup keypress pointerdown pointerup pointermove pointerover pointerout mousedown mouseup mousemove mouseover mouseout wheel touchstart touchmove touchend dragstart dragover drop'.split(' '))})
    addEventListener(type, (event) => { for (const at of event.composedPath()) { if (event.cancelBubble) return; run(at, event); } });
  for (const type of ['load', 'error', 'focus', 'blur', 'mouseenter', 'mouseleave', 'pointerenter', 'pointerleave', 'scroll', 'toggle'])
    addEventListener(type, (event) => run(event.target === document || event.target === window ? document.body : event.target, event), true);
})();`;

/**
 * A frame that follows a link is lost, and the page with it. So a link that nobody in the page has dealt with is told to the app instead. A press
 * that the page keeps from getting to the end asks for a window of its own, which the sandbox does not give.
 */
const links = `(() => {
  const lead = window.open;
  let pressed = null;
  addEventListener('click', (event) => {
    const at = event.composedPath().find((one) => one.matches?.('a[href], area[href]')), to = at?.getAttribute('href').trim();
    if (!to || to.startsWith('#')) return;
    const target = at.getAttribute('target');
    at.setAttribute('target', '_blank');
    pressed = event;
    setTimeout(() => {
      target === null ? at.removeAttribute('target') : at.setAttribute('target', target);
      if ((pressed === null || !event.defaultPrevented) && !/^javascript:/i.test(to)) lead(to);
    });
  }, true);
  addEventListener('click', (event) => {
    if (event !== pressed || event.defaultPrevented) return;
    event.preventDefault();
    pressed = null;
  });
})();`;

/** A page whole, or in the order in which it can be seen while it is written: first how it looks, last what moves it. */
export type Page = string | { height?: number; waiting?: string[]; style?: string; body?: string; script?: string };

const isText = (value: unknown): value is string => typeof value === 'string';
const fields: Record<string, [string, (value: unknown) => boolean]> = {
  height: ['a number of pixels from 40 to 4000', (value) => typeof value === 'number' && value >= 40 && value <= 4000],
  waiting: ['a list of up to 10 short texts', (value) => Array.isArray(value) && value.length <= 10 && value.every((line) => isText(line) && line.length <= 200)],
  style: ['CSS as text', isText],
  body: ['HTML as text', isText],
  script: ['a script as text', isText],
};

/** `before`: the page some fields of which are sent again. */
export function readPage(given: unknown, before: Page | null): { page: Page; faults: string[] } {
  if (isText(given) && given.trim() !== '') return { page: given, faults: [] };
  if (!isFields(given)) throw new Refused('surface-page', '"page" has to be HTML as text, or {"height", "waiting", "style", "body", "script"}.');
  const faults: string[] = [];
  const good = Object.entries(given).filter(([name, value]) => {
    const [what, fits] = (Object.hasOwn(fields, name) && fields[name]) || [];
    if (fits?.(value)) return true;
    faults.push(what ? `/${name} has to be ${what}.` : `There is no "${name}" in a page; there are ${Object.keys(fields).join(', ')}.`);
    return false;
  });
  const page = { ...(isFields(before) ? before : {}), ...Object.fromEntries(good) };
  if (!page.body) throw new Refused('surface-page', faults[0] ?? '"page" needs a "body".');
  return { page, faults };
}

export const htmlOf = (page: Page): string =>
  isText(page) ? page : `${page.style ? `<style>${page.style}</style>` : ''}${page.body ?? ''}${page.script ? `<script>${page.script}</script>` : ''}`;

/** A module gets nothing from anywhere here, so all that is left of it is that it runs last and by itself. */
const asClassic = (script: string) => `addEventListener('DOMContentLoaded', async () => { 'use strict';\n${script}\n});`;

/**
 * What the browser gets: the page with `surface` in it, and a policy that knows its scripts by what they are. A script this does not find
 * (the page writes it later, or hides it from a plain search) does not run. The kind of document has to stay the first word, or old rules of
 * layout hold.
 *
 * While it is still being written (`isGrowing`) nothing of its own runs: half of a script would fail, or do half of what it should.
 */
export function asServed(page: Page, isGrowing = false): { html: string; policy: string } {
  const known = new Set<string>();
  const allowed = (script: string) => {
    known.add(`'sha256-${createHash('sha256').update(script).digest('base64')}'`);
    return script;
  };
  const body = htmlOf(page)
    .replace(/^\s*<!doctype[^>]*>/i, '')
    // As the browser reads it, or the hashes differ.
    .replace(/\r\n?/g, '\n')
    .replace(/(<script\b([^>]*)>)([^]*?)(?=<\/script)/gi, (whole, tag: string, attributes: string, script: string) => {
      if (isGrowing) return whole;
      const type = attributes.match(/\btype\s*=\s*["']?([^"'\s>]*)/i)?.[1]?.toLowerCase();
      if (type === 'module') return `<script>${allowed(first + asClassic(script))}`;
      return !type || /^(?:text|application)\/(?:java|ecma)script$/.test(type) ? tag + allowed(first + script) : whole;
    });
  const html = `<!doctype html><script>${allowed(first + bridge + (isGrowing ? '' : words + links))}</script>${body}`;
  return { html, policy: `${policy}; script-src ${[...known].join(' ')} 'unsafe-eval'` };
}

/** `connection-allowlist` shuts all of the network at once, also what a policy does not reach. Of the browsers we tried only Chrome knows it. */
export function answerWith(page: Page, isGrowing = false): Answered {
  const { html, policy } = asServed(page, isGrowing);
  return { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': policy, 'connection-allowlist': '()', 'x-dns-prefetch-control': 'off' }, body: Readable.from([html]) };
}

export const pageAddress = '/api/surfaces/page/';

/** Addresses of pages. Each is known to one device only and good for as long as its screen shows that version. */
export function ticketsOf() {
  const tickets = new Map<string, { surfaceId: string; version: number; deviceId: string }>();
  return {
    give(to: { surfaceId: string; version: number; deviceId: string }): string {
      const ticket = randomBytes(24).toString('base64url');
      tickets.set(ticket, to);
      return ticket;
    },
    end: (ticket: string | null) => void (ticket && tickets.delete(ticket)),
    read(ticket: string, deviceId: string): { surfaceId: string; version: number } | null {
      const its = tickets.get(ticket);
      return its?.deviceId === deviceId ? its : null;
    },
  };
}
