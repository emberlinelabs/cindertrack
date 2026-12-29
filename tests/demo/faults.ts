// What a machine can see of a page that is wrong: text cut off or covered, too little contrast, small targets under a finger, keys in the place of
// words. `faultsIn` runs in the page and so names nothing from outside itself.
import type { Language } from '../../protocol/languages.ts';
import { filesOf, folders, formsIn } from '../word-files.ts';

export interface Asked { isPhone: boolean; keys: string[]; foreign: string[] }

const words = new Map<string, Pick<Asked, 'keys' | 'foreign'>>();
/** The keys of all texts, and as patterns the English ones that this language says in other words. */
export function wordsFor(language: Language): Pick<Asked, 'keys' | 'foreign'> {
  const known = words.get(language);
  if (known) return known;
  const its = folders.filter((folder) => folder !== 'tui/words').map((folder) => [formsIn(filesOf(folder, 'en')!), formsIn(filesOf(folder, language)!)] as const);
  const mine = new Set(its.flatMap(([, texts]) => [...texts.values()].flatMap(Object.values)));
  const foreign = its.flatMap(([english]) => [...english.values()].flatMap(Object.values))
    // What is nearly all hole would match everything.
    .filter((text) => !mine.has(text) && text.replaceAll(/\{\w+\}|\W/g, '').length > 3 && !(text.includes('{') && text.replaceAll(/\{\w+\}/g, '').trim().split(/\s+/).length < 2))
    .map((text) => `^${text.replaceAll(/[.*+?^$()|[\]\\]/g, '\\$&').replaceAll(/\{\w+\}/g, '.+')}$`);
  const both = { keys: its.flatMap(([english]) => [...english.keys()]), foreign: language === 'en' ? [] : [...new Set(foreign)] };
  words.set(language, both);
  return both;
}

/** WebKit's word for a size that changed while sizes were told: it tells the rest with the next frame, and nobody sees anything of it. */
export const isNoFault = (message: string): boolean => message.startsWith('ResizeObserver loop');

/** One line for each fault: its kind, the text, where it stands and how bad it is. */
export function faultsIn({ isPhone, keys, foreign }: Asked): string[] {
  const found = new Set<string>();
  const root = document.documentElement;
  const nameOf = (one: Element): string => {
    const own = (it: Element) => `${it.localName}${typeof it.className === 'string' && it.className ? `.${it.className.trim().split(/\s+/).slice(0, 2).join('.')}` : ''}`;
    const around = one.parentElement?.closest('[class]');
    return `${around && around !== document.body ? `${own(around)} > ` : ''}${own(one)}`;
  };
  const say = (kind: string, text: string, one: Element, more = '') => found.add(`${kind}  "${text.trim().replaceAll(/\s+/g, ' ').slice(0, 70)}"  ${nameOf(one)}${more && `  ${more}`}`);

  if (root.scrollWidth > innerWidth + 1) say('sideways', '', root, `${root.scrollWidth} in ${innerWidth}`);

  const brush = document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  brush.canvas.width = brush.canvas.height = 1;
  const seen = new Map<string, number[]>();
  const rgba = (colour: string): number[] => {
    if (!seen.has(colour)) {
      brush.clearRect(0, 0, 1, 1);
      brush.fillStyle = colour;
      brush.fillRect(0, 0, 1, 1);
      const [red, green, blue, alpha] = brush.getImageData(0, 0, 1, 1).data;
      seen.set(colour, [red!, green!, blue!, alpha! / 255]);
    }
    return seen.get(colour)!;
  };
  const over = (top: number[], below: number[], by = 1) => [0, 1, 2].map((at) => top[at]! * top[3]! * by + below[at]! * (1 - top[3]! * by)).concat(1);
  const light = (colour: number[]) => [0.2126, 0.7152, 0.0722].reduce((sum, part, at) => { const one = colour[at]! / 255; return sum + part * (one <= 0.04045 ? one / 12.92 : ((one + 0.055) / 1.055) ** 2.4); }, 0.05);
  /** Null: a picture lies behind it. */
  const groundOf = (one: Element): { ground: number[]; fades: number } | null => {
    const layers: number[][] = [];
    let fades = 1;
    let isWhole = false;
    for (let at: Element | null = one; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      fades *= Number(style.opacity);
      if (isWhole) continue;
      if (style.backgroundImage !== 'none') return null;
      const colour = rgba(style.backgroundColor);
      if (colour[3]! > 0) layers.push(colour);
      isWhole = colour[3] === 1;
    }
    return { ground: layers.reduceRight((below, top) => over(top, below), [255, 255, 255, 1]), fades };
  };
  const contrast = (one: Element, colour: string): number | null => {
    const its = groundOf(one);
    if (!its) return null;
    const both = [light(over(rgba(colour), its.ground, its.fades)), light(its.ground)];
    return Math.max(...both) / Math.min(...both);
  };
  const isOff = (one: Element) => one.closest(':disabled, [aria-disabled="true"], [inert]') !== null;
  const isShown = (one: Element) => one.checkVisibility({ opacityProperty: true, visibilityProperty: true, contentVisibilityAuto: true });
  const isOverPage = (one: Element) => one.closest('dialog, [popover]') !== null;
  /** Whether it is drawn over that one there. What scrolls away under a head is as it should be, and what only takes a finger hides nothing. */
  const hides = (top: Element, one: Element, x: number, y: number): boolean => {
    if (one.contains(top) || top.contains(one) || top.localName === 'mark' || !isShown(top) || (isOverPage(top) && !isOverPage(one)) || (top.closest('.panel, .veil') && !one.closest('.panel'))) return false;
    let scroller: Element | null = one;
    while (scroller && !/auto|scroll/.test(getComputedStyle(scroller).overflow)) scroller = scroller.parentElement;
    if (scroller && !scroller.contains(top)) return false;
    let paints = top.closest('svg, img, canvas') !== null || [...top.childNodes].some((its) => { if (its.nodeType !== 3) return false; const range = document.createRange(); range.selectNodeContents(its); return [...range.getClientRects()].some((box) => box.left <= x && x <= box.right && box.top <= y && y <= box.bottom); });
    for (let at: Element | null = top; at && !at.contains(one); at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.position === 'sticky') return false;
      paints ||= rgba(style.backgroundColor)[3]! > 0.3;
    }
    return paints;
  };
  const pressable = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [role="button"], [role^="menuitem"], [role="tab"], [role="option"], [role="switch"], [role="radio"]';

  const isKey = new Set(keys);
  const english = foreign.map((one) => new RegExp(one, 's'));
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const text = node.textContent!.trim();
    const one = node.parentElement!;
    if (!text || /^(?:script|style|title)$/.test(one.localName) || one.closest('.sr-only, .xterm, .cm-editor, svg') || !isShown(one)) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const boxes = [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
    const box = boxes[0];
    if (!box) continue;
    if (/\{\w+\}|\bundefined\b|\bNaN\b|\[object /.test(text) && !one.closest('.wrote, code, pre')) say('hole', text, one);
    if (isKey.has(text) && text.includes('.')) say('key', text, one);
    if (!one.closest('.wrote, .head-words, .transcript table, bdi, code, pre') && english.some((its) => its.test(text))) say('English', text, one);

    // Cut off by something around it, without dots, a fade or a way to scroll.
    let isCut = false;
    for (let around: Element | null = one, hasDots = false; around && around !== document.body; around = around.parentElement) {
      const style = getComputedStyle(around);
      hasDots ||= style.textOverflow === 'ellipsis' || (style.webkitLineClamp !== 'none' && style.webkitLineClamp !== '');
      const edge = around.getBoundingClientRect();
      const out = Math.max(...boxes.map((its) => Math.max(edge.left - its.left, its.right - edge.right)));
      const below = Math.max(...boxes.map((its) => Math.min(its.bottom - edge.bottom, its.height)));
      if (/auto|scroll/.test(style.overflowX + style.overflowY)) { isCut ||= out > 1 || below > 1; break; }
      // Said only to a screen reader.
      if (edge.width < 3 || edge.height < 3 || style.clipPath === 'inset(50%)') { isCut = true; break; }
      if (/hidden|clip/.test(style.overflowX) && out > 1.5) {
        isCut = true;
        if (hasDots && one.closest('button, [role="tab"], label, h1, h2, h3, th')) say('dots', text, one, `${Math.round(out)} px`);
        else if (!hasDots && style.maskImage === 'none') say('cut', text, one, `${Math.round(out)} px by ${nameOf(around)}`);
        break;
      }
      if (/hidden|clip/.test(style.overflowY) && below > 3) { isCut = true; if (!hasDots && style.maskImage === 'none') say('cut below', text, one, `${Math.round(below)} px by ${nameOf(around)}`); break; }
      if (style.position === 'fixed') break;
    }

    // Something else is drawn over a part of it.
    const isInView = box.top >= 0 && box.bottom <= innerHeight && box.left >= 0 && box.right <= innerWidth;
    if (!isCut && isInView && box.width > 10 && getComputedStyle(one).pointerEvents !== 'none') {
      const middle = (box.top + box.bottom) / 2;
      const strange = [box.left + 2, (box.left + box.right) / 2, box.right - 2].flatMap((x) => { const top = document.elementFromPoint(x, middle); return top && hides(top, one, x, middle) ? [top] : []; });
      if (strange.length > 0) say('covered', text, one, `${strange.length} of 3 by ${nameOf(strange[0]!)}`);
    }

    const style = getComputedStyle(one);
    const many = isOff(one) || /^[·•–—|/→]$/.test(text) ? null : contrast(one, style.color);
    const isLarge = Number.parseFloat(style.fontSize) >= 24;
    if (many !== null && many < (isLarge ? 2.95 : 4.45)) say('contrast', text, one, many.toFixed(2));
  }

  for (const one of document.querySelectorAll<HTMLElement>(pressable)) {
    if (!isShown(one)) continue;
    // A switch is pressed with its words.
    const box = (one.closest('label') ?? one).getBoundingClientRect();
    if (box.width < 1 || box.height < 1) continue;
    const name = one.getAttribute('aria-label') ?? (one.textContent?.trim() || one.getAttribute('title') || one.getAttribute('placeholder') || '');
    if (!name && !one.id && !one.closest('label')) say('no name', '', one);
    const icon = one.querySelector('svg');
    if (icon && !one.textContent?.trim() && !isOff(one) && !icon.closest('.logo')) {
      const many = contrast(icon, getComputedStyle(icon).color);
      if (many !== null && many < 2.95) say('contrast', name, icon, many.toFixed(2));
    }
    // How far a finger may miss it. A link among words is as high as its line.
    const x = (box.left + box.right) / 2;
    const y = (box.top + box.bottom) / 2;
    if (!isPhone || isOff(one) || x < 22 || y < 22 || x > innerWidth - 22 || y > innerHeight - 22 || (one.localName === 'a' && getComputedStyle(one).display === 'inline')) continue;
    const hits = (dx: number, dy: number) => { const top = document.elementFromPoint(x + dx, y + dy); return top !== null && (one.contains(top) || (top.closest('label')?.contains(one) ?? false)); };
    if (!hits(0, 0)) continue;
    const reach = (dx: number, dy: number) => { let far = 0; while (far < 22 && hits(dx * (far + 1), dy * (far + 1))) far++; return far; };
    const [wide, high] = [reach(1, 0) + reach(-1, 0), reach(0, 1) + reach(0, -1)];
    if (wide < 42 || high < 42) say('small', name, one, `${wide} x ${high}`);
  }
  return [...found];
}
