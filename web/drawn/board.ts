import { factorNow } from '../parts/in-text.ts';
import { t } from '../words/words.ts';
import { isOver, kindOf, type Figure, type Kind } from './figures.ts';
import { clamp, make, markOf, type Drawing, type Kid, type Room, type Stage } from './stage.ts';
import './board.css';

/** So many tiles a word has room for on a phone; `web/words` keeps to it. */
export const leastTiles = 8;
type Tone = 'plain' | 'quiet' | 'asks' | 'done' | 'failed' | 'sign';
/** A tile over and under its axle, and the letter on it. */
const tones: Record<Tone, [string, string, string]> = {
  plain: ['#23262a', '#1b1d20', '#f6f1e4'], quiet: ['#23262a', '#1b1d20', '#9b9891'], asks: ['#ffd23a', '#f3bb0a', '#121315'],
  done: ['#137546', '#0f653b', '#ffffff'], failed: ['#b3323a', '#9c272f', '#ffffff'], sign: ['#23262a', '#1b1d20', '#ffc917'],
};
const letters = 'ABCDEFGHIJKLMNOPRSTUVWXYZ0123456789';
const sharp = 2, pictures = 18, duration = 620;
/** Of a word as one sees it: a letter with its marks is one tile. */
const inLetters = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const lettersOf = (word: string) => Array.from(inLetters.segment(word), ({ segment }) => segment);

interface Tile { char: string; tone: Tone }
interface Flaps { window: HTMLElement; strip: HTMLCanvasElement | null; w: number; h: number; many: number; now: Tile[]; says: string }

/** As such a board has them; which letter that is, the language says. */
const large = (word: string) => word.toLocaleUpperCase(document.documentElement.lang || undefined);
const words: Record<Kind, () => string> = {
  think: () => t('drawn.words.think'), write: () => t('drawn.words.write'), run: () => t('drawn.words.run'), read: () => t('drawn.words.read'), change: () => t('drawn.words.change'), search: () => t('drawn.words.search'),
  fetch: () => t('drawn.words.fetch'), helper: () => t('drawn.words.helper'), plan: () => t('drawn.words.plan'), other: () => t('drawn.words.any'), fold: () => t('drawn.words.fold'),
};

/** In a language read from the right the first letter stands on the right; a name in other letters keeps its own way. */
export function turnRound<Of extends { char: string }>(tiles: Of[]): void {
  tiles.reverse();
  const isOther = ({ char }: Of) => /[^\s\p{Script=Hebrew}]/u.test(char);
  for (let from = 0; from < tiles.length; from++) {
    let to = from;
    while (to < tiles.length && isOther(tiles[to]!)) to++;
    if (to > from + 1) tiles.splice(from, to - from, ...tiles.slice(from, to).reverse());
    from = to;
  }
}
/** `.drawn-sign`, which grows with the text. */
const signHigh = () => 34 * factorNow();

/** The board of an airport: the chat is the gate, and each subagent a line of letters that turn. */
export function createBoard({ host, leader, isRtl, isStill: isAsleep, run }: Stage): Drawing {
  const all = new Map<string, Flaps>();
  const tiles = new Map<string, HTMLCanvasElement>();
  const board = make('div', 'drawn-board', host);
  const sign = make('div', 'drawn-sign', board);
  sign.innerHTML = '<svg viewBox="0 0 16 16"><path d="M4.5 4.5l7 7M11.5 5.5v6h-6"/></svg>';
  make('b', '', sign).textContent = t('drawn.arrivals');
  const gate = make('span', 'drawn-gate', sign);
  make('span', '', gate).textContent = t('drawn.gate');
  const flag = make('em', '', gate);
  markOf(leader.agent, flag);
  make('bdi', '', flag).textContent = leader.name;
  const flapsOf = (): Flaps => ({ window: make('div', 'drawn-flaps', board), strip: null, w: 0, h: 0, many: 0, now: [], says: '' });
  const tally = flapsOf();
  const face = getComputedStyle(host).fontFamily;
  let counts = '';

  /** One tile at rest, painted once for each letter and size. */
  function tile({ char, tone }: Tile, w: number, h: number): HTMLCanvasElement {
    const key = `${char} ${tone} ${w} ${h}`;
    const known = tiles.get(key);
    if (known) return known;
    const it = Object.assign(document.createElement('canvas'), { width: w * sharp, height: h * sharp }), ctx = it.getContext('2d')!, [over, under, ink] = tones[tone];
    ctx.scale(sharp, sharp);
    ctx.beginPath(); ctx.roundRect(0.5, 0.5, w - 1.5, h - 1, Math.min(2.5, w / 8)); ctx.clip();
    ctx.fillStyle = over; ctx.fillRect(0, 0, w, h / 2);
    ctx.fillStyle = under; ctx.fillRect(0, h / 2, w, h / 2);
    Object.assign(ctx, { fillStyle: ink, font: `600 ${Math.round(h * 0.66)}px ${face}`, textAlign: 'center' });
    // A wide letter is drawn narrower, as it is on such a board.
    ctx.save(); ctx.translate(w / 2 - 0.4, h * 0.735); ctx.scale(Math.min(1, (w * 0.8) / Math.max(1, ctx.measureText(char).width)), 1); ctx.fillText(char, 0, 0); ctx.restore();
    ctx.fillStyle = 'rgb(0 0 0 / 0.75)'; ctx.fillRect(0, h / 2 - 0.5, w, 1);
    tiles.set(key, it);
    return it;
  }
  /** From one letter to the next: the upper half falls over the lower one. */
  function turning(ctx: CanvasRenderingContext2D, a: Tile, b: Tile, p: number, x: number, y: number, w: number, h: number): void {
    const [old, next] = [tile(a, w, h), tile(b, w, h)], [W, H] = [w * sharp, (h * sharp) / 2], half = h / 2, high = Math.abs(Math.cos(p * Math.PI)) * half;
    ctx.drawImage(next, 0, 0, W, H, x, y, w, half);
    ctx.drawImage(old, 0, H, W, H, x, y + half, w, half);
    if (p < 0.5) ctx.drawImage(old, 0, 0, W, H, x, y + half - high, w, high);
    else ctx.drawImage(next, 0, H, W, H, x, y + half, w, high);
    ctx.fillStyle = `rgb(0 0 0 / ${(0.5 * Math.sin(p * Math.PI)).toFixed(2)})`;
    ctx.fillRect(x, p < 0.5 ? y + half - high : y + half, w - 1, high);
  }
  /** All pictures of the turning, one under the other, painted once: then the strip is moved behind its window. */
  function turn(flaps: Flaps, word: string, tone: Tone, isStill: boolean): Promise<void> {
    const says = `${word} ${tone} ${flaps.w} ${flaps.h} ${flaps.many}`;
    if (isStill && flaps.says === says) return Promise.resolve();
    flaps.says = says;
    const { w, h, many } = flaps, isFilled = tone === 'asks' || tone === 'done' || tone === 'failed';
    const chars = lettersOf(word).slice(0, many);
    const goal = Array.from({ length: many }, (_, at): Tile => { const char = chars[at] ?? ' '; return { char, tone: char === ' ' && !isFilled ? 'plain' : tone }; });
    if (isRtl) turnRound(goal);
    const from = flaps.now.length === many ? flaps.now : goal.map((): Tile => ({ char: ' ', tone: 'plain' }));
    const ways = goal.map((to, at) => {
      const old = from[at]!;
      if (old.char === ' ' && to.char === ' ' && old.tone === to.tone) return [to];
      return [old, ...Array.from({ length: at % 3 === 0 ? 3 : 2 }, (): Tile => ({ char: letters[Math.floor(Math.random() * letters.length)]!, tone: 'plain' })), to];
    });
    flaps.now = goal;
    const count = isStill || isAsleep() ? 1 : pictures;
    const strip = make('canvas', '');
    Object.assign(strip, { width: w * many * sharp, height: h * count * sharp });
    Object.assign(strip.style, { width: `${w * many}px`, height: `${h * count}px`, transform: `translateY(${-h * (count - 1)}px)` });
    const ctx = strip.getContext('2d')!;
    ctx.scale(sharp, sharp);
    for (let n = 0; n < count; n++) ways.forEach((way, at) => {
      const p = n === count - 1 ? way.length - 1 : clamp(n * 0.4 - at * 0.32, 0, way.length - 1), i = Math.floor(p);
      if (p === i) ctx.drawImage(tile(way[i]!, w, h), at * w, n * h, w, h);
      else turning(ctx, way[i]!, way[i + 1]!, p - i, at * w, n * h, w, h);
    });
    flaps.window.replaceChildren(strip);
    flaps.strip = strip;
    return count === 1 ? Promise.resolve() : run(strip, [{ transform: 'translateY(0)' }, { transform: `translateY(${-h * (count - 1)}px)` }], { duration, easing: `steps(${count - 1})` });
  }
  function cut(flaps: Flaps, w: number, h: number, many: number, x: number, y: number): void {
    Object.assign(flaps, { w, h, many });
    Object.assign(flaps.window.style, { transform: `translate(${x}px, ${y}px)`, width: `${w * many - 1}px`, height: `${h}px` });
  }
  const wordOf = (kid: Kid, many: number): string => large(sayingOf(kid, many));
  function sayingOf({ figure }: Kid, many: number): string {
    const { is, doing } = figure;
    if (is === 'queued') return t('drawn.words.queued');
    if (is === 'asks' || is === 'waits') return t('drawn.words.asks');
    if (is === 'done') return t('drawn.words.done');
    if (is === 'stopped') return t('drawn.words.stopped');
    if (is === 'failed') return t('drawn.words.failed');
    // Where the tiles are small there is room for what it is at, too.
    const what = many > 11 && doing && doing.kind !== 'other' ? ` ${(doing.text.split(', ')[0]!.split('/').at(-1) ?? '').trim()}` : '';
    return words[kindOf(figure)]() + what;
  }
  const toneOf = ({ figure }: Kid): Tone => ({ asks: 'asks', waits: 'asks', done: 'done', stopped: 'quiet', failed: 'failed', queued: 'quiet', working: kindOf(figure) === 'think' ? 'quiet' : 'plain' } as const)[figure.is];
  const flip = (kid: Kid, isStill = false) => { const flaps = all.get(kid.figure.key)!; return turn(flaps, wordOf(kid, flaps.many), toneOf(kid), isStill); };
  const ring = () => void run(flag, [{ opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }], { duration });
  /** How many are through, of how many; where those that ended are gone it has nothing to say. */
  function count({ isTray, isSmall, wide }: Room, side: number, figures: Figure[]): void {
    const says = `${figures.filter(isOver).length}/${figures.length}`;
    tally.window.hidden = isTray;
    if (isTray) return;
    const [w, h, many] = [isSmall ? 9 : 12, isSmall ? 14 : 18, says.length];
    sign.style.paddingInlineEnd = `${side + w * many + 5}px`;
    cut(tally, w, h, many, wide - side - w * many + 1, (signHigh() - h) / 2);
    const isChanged = counts !== '' && counts !== says;
    counts = says;
    void turn(tally, says, 'sign', !isChanged);
  }

  return {
    rest: 700,
    place(room, kids, figures) {
      const { wide, high, step, top, isSmall, isTray } = room, side = isSmall ? 7 : isTray ? 14 : 18;
      const over = Math.max(0, top - signHigh());
      Object.assign(board.style, { insetBlockStart: `${over}px`, height: `${high - over}px` });
      board.toggleAttribute('data-narrow', wide < 240);
      board.toggleAttribute('data-small', isSmall);
      const all_ = wide - 2 * side, tall = Math.round(Math.min(step * 0.62, 52)), w = Math.floor(all_ / Math.max(leastTiles, Math.round(all_ / (tall * 0.76)))), many = Math.floor(all_ / w), h = Math.min(tall, Math.round(w * 1.52));
      for (const kid of kids) {
        const { key } = kid.figure;
        const isNew = !all.has(key);
        if (isNew) all.set(key, flapsOf());
        const flaps = all.get(key)!, isCut = flaps.w !== w || flaps.h !== h || flaps.many !== many;
        cut(flaps, w, h, many, side, Math.round(kid.y - h / 2 - over));
        if (isNew) void turn(flaps, '', 'plain', true);
        else if (isCut) void flip(kid, true);
      }
      count(room, side, figures);
    },
    stand(kid) {
      const flaps = all.get(kid.figure.key)!, word = wordOf(kid, flaps.many);
      if (!flaps.says.startsWith(`${word} ${toneOf(kid)} `)) void flip(kid, true);
    },
    come: (kid) => { ring(); return flip(kid); },
    act: (kid) => void flip(kid),
    ask: (kid) => { ring(); return flip(kid); },
    answer: (kid) => { ring(); return flip(kid); },
    done: (kid) => flip(kid).then(ring),
    leave(kid, isEnd) {
      all.get(kid.figure.key)?.window.remove();
      all.delete(kid.figure.key);
      if (isEnd) ring();
      return Promise.resolve();
    },
    end: ring,
  };
}
