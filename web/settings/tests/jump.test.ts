import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { jumpTo } from '../jump.ts';

/** What the page would tell of its size, told by hand. */
let grows: (() => void) | null;
beforeEach(() => {
  grows = null;
  vi.stubGlobal('ResizeObserver', class {
    tell: () => void;
    constructor(tell: () => void) { this.tell = tell; }
    observe() { grows = this.tell; }
    disconnect() { grows = null; }
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = '';
});
function open() {
  document.body.innerHTML = '<div id="page"><article><div class="leaf-line" id="row"><span>Play a sound</span></div></article></div>';
  const [page, row] = [document.getElementById('page')!, document.getElementById('row')!];
  let top = 500;
  row.getBoundingClientRect = () => ({ top: top - page.scrollTop }) as DOMRect;
  return { page, row, moves: (to: number) => { top = to; grows?.(); } };
}

test('the row is held where it is while parts over it come', () => {
  const { page, moves } = open();
  jumpTo(page, 'Play a sound');
  expect(page.scrollTop).toBe(500);
  moves(700);
  expect(page.scrollTop).toBe(700);
});

test('what ends the waiting ends the holding and the mark too', () => {
  const { page, row, moves } = open();
  const [adds, removes] = [vi.spyOn(document, 'addEventListener'), vi.spyOn(document, 'removeEventListener')];
  jumpTo(page, 'Play a sound')();
  expect(grows).toBe(null);
  expect(row.hasAttribute('data-found')).toBe(false);
  expect(removes.mock.calls.length).toBe(adds.mock.calls.length);
  moves(900);
  expect(page.scrollTop).toBe(500);
});

test('whoever scrolls by the scrollbar is not pulled back, and what we set ourselves is no such scrolling', () => {
  const { page, moves } = open();
  jumpTo(page, 'Play a sound');
  page.dispatchEvent(new Event('scroll'));
  moves(600);
  expect(page.scrollTop, 'our own scroll').toBe(600);
  page.scrollTop = 40;
  page.dispatchEvent(new Event('scroll'));
  moves(900);
  expect(page.scrollTop).toBe(40);
});

test('a text that keeps itself is a row of its own: it is marked, not its whole group, and one writes in it at once', () => {
  document.body.innerHTML = `<div id="page"><article><section class="leaf-part"><button>First</button>
    <form><div class="field" data-look="row"><label for="email">Email</label><span><input id="email"></span></div></form></section></article></div>`;
  jumpTo(document.getElementById('page')!, 'Email');
  expect(document.querySelector('[data-found]')!.className).toBe('field');
  expect(document.activeElement!.id).toBe('email');
});

test('the sample of a style and the name of a tab hold the same words, and neither is the row', () => {
  document.body.innerHTML = `<div id="page"><nav>Line numbers</nav><article><section class="leaf-part"><div inert><div class="leaf-switch">Line numbers</div></div></section>
    <section class="leaf-part"><div class="leaf-switch" id="real"><span>Line numbers</span><input></div></section></article></div>`;
  jumpTo(document.getElementById('page')!, 'Line numbers');
  expect(document.querySelector('[data-found]')!.id).toBe('real');
});

test('the focus goes to the control of the row and never to its way back: the next Enter would reset it', () => {
  document.body.innerHTML = `<div id="page"><article><div class="leaf-line"><div><span>Text size</span><span class="leaf-back"><button>Reset to default</button></span></div><button id="size">Large</button></div>
    <section class="leaf-part"><header><h2>Fonts</h2><span class="source"><button>Reset to default</button></span></header><button id="font">Inter</button></section></article></div>`;
  const page = document.getElementById('page')!;
  jumpTo(page, 'Text size')();
  expect(document.activeElement!.id).toBe('size');
  jumpTo(page, 'Fonts');
  expect(document.activeElement!.id).toBe('font');
});

test('a row that is gone moves nothing any more', () => {
  const { page, row, moves } = open();
  jumpTo(page, 'Play a sound');
  row.remove();
  moves(900);
  expect(page.scrollTop).toBe(500);
  expect(grows).toBe(null);
});
