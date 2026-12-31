import { isHeld, isOver } from './figures.ts';
import { clamp, make, markOf, mix, settles, travels, type Drawing, type Kid, type Room, type Stage } from './stage.ts';
import './score.css';

// Ten to a space between two lines; 0, 0 is the middle of the head, or of the lowest one.
const head = (x: number, y: number, isOpen = false) => `<g transform="translate(${x} ${y}) rotate(-22)"><ellipse rx="6.6" ry="4.7" fill="currentColor"/>${isOpen ? '<ellipse rx="4.9" ry="2.5" class="hole"/>' : ''}</g>`;
const stem = (x: number, y: number, long: number) => `<path d="M${x} ${y}v${long}" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>`;
const beam = (x0: number, y0: number, x1: number, y1: number) => `<path d="M${x0} ${y0}L${x1} ${y1}v5L${x0} ${y0 + 5}z" fill="currentColor"/>`;
interface Sign { /** Its height on the staff, in spaces from the top line. */ line: number; is: string; /** How much room it takes. */ wide: number }
const quarter = { is: head(0, 0) + stem(6, -2, -32), wide: 1 };
const pair = { is: head(0, 0) + head(17, -5) + stem(6, -2, -30) + stem(23, -7, -30) + beam(5.3, -34, 23.7, -39), wide: 1.8 };
/** Each kind of act has a sign and a height of its own; a thought is a rest. */
const signs: Record<string, Sign> = {
  think: { line: 1, is: '<rect x="-6.5" width="13" height="5.2" rx="0.8" fill="currentColor"/>', wide: 1 },
  read: { ...quarter, line: 3 },
  search: { ...pair, line: 3.5 },
  fetch: { ...pair, line: 2.5 },
  run: { line: 0.5, is: head(0, 0) + stem(-6, 2, 32), wide: 1 },
  change: { line: 2, is: head(0, 0, true) + stem(6, -2, -32), wide: 1 },
  write: { line: 3, is: head(0, 0) + head(17, -10) + stem(6, -2, -28) + stem(23, -12, -28) + beam(5.3, -31, 23.7, -41), wide: 1.8 },
  other: { ...quarter, line: 2 },
  hold: { line: 2, is: `${head(0, 0, true)}<path d="M-11 -24a11 10 0 0 1 22 0" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"/><circle cy="-26" r="2.2" fill="currentColor"/>`, wide: 1.3 },
  flag: { line: 0, is: `${head(0, 0)}${stem(6, -2, -30)}<path d="M6 -32c1 9 11 10 8 21 0-7-5-9-8-10z" fill="currentColor"/>`, wide: 1 },
};
const signOf = (kind: string): Sign => signs[kind] ?? signs.other!;

const conductor = `<div class="drawn-disc"><i class="drawn-flash"></i><svg viewBox="0 0 100 100">
  <path d="M22 104C22 80 26 66 40 62h20c14 4 18 18 18 42z" class="coat"/><path d="M50 66l-1.6 38h3.2z" class="seam"/><path d="M42.5 61.5q7.5 4 15 0l-1-4h-13z" class="cuff"/>
  <path d="M37 41c-5-3-4-10 1-11-1-6 6-9 9-7 4-4 11-2 12 2 6 0 8 7 5 11 2 5-1 9-4 9-1 9-5 13-10 13s-9-4-10-13c-1 0-2-2-3-4z" class="coat"/></svg></div>
  <svg class="drawn-arm" data-is="open" viewBox="0 0 100 100"><path d="M29 71L17 82 13 60" class="sleeve"/><path d="M12.8 58.5l-.5-3" class="band"/><path d="M12 53l-3.5-6M12 52.5l-.5-7.5M12.5 52.5l2.6-6.5" class="finger"/></svg>
  <svg class="drawn-arm" data-is="baton" viewBox="0 0 100 100"><path d="M89.5 50L106 12" class="stick"/><path d="M71 71L84 81 88.5 59" class="sleeve"/><path d="M88.8 57.5l.5-3" class="band"/><circle cx="89.8" cy="51.5" r="3.7" class="cuff"/></svg>`;

interface Note { it: HTMLElement; end: number }
interface Own { it: HTMLElement; lines: HTMLElement; strip: HTMLElement; string: HTMLElement; bar: HTMLElement; notes: Note[]; x: number; y: number; wide: number; end: number; at: number | null; laid: string }

/** An orchestra: the chat conducts, each subagent has a staff, and each thing it does is a note on it. */
export function createScore({ host, leader, run }: Stage): Drawing {
  const all = new Map<string, Own>();
  const stands = make('div', '', host);
  const bracket = make('i', 'drawn-bracket', stands);
  const maestro = make('div', 'drawn-maestro', host);
  maestro.innerHTML = conductor;
  const [flash, open, baton] = [maestro.querySelector('.drawn-flash')!, maestro.querySelector('[data-is="open"]')!, maestro.querySelector('[data-is="baton"]')!];
  markOf(leader.agent, maestro);
  const air = make('div', '', host);
  let gap = 5;
  let tip: [number, number] = [0, 0];
  let room: Room;

  const drawn = (kind: string, into: HTMLElement) => { const it = make('span', 'drawn-note', into); it.innerHTML = `<svg viewBox="0 0 1 1" width="1" height="1">${signOf(kind).is}</svg>`; return it; };
  const flashes = () => void run(flash, [{ opacity: 0 }, { opacity: 0.55, offset: 0.25 }, { opacity: 0 }], { duration: 640 });
  const beat = () => {
    flashes();
    void run(baton, [{ transform: 'rotate(0)' }, { transform: 'rotate(-20deg)', offset: 0.3 }, { transform: 'rotate(15deg)', offset: 0.62 }, { transform: 'rotate(0)' }], { duration: 620, easing: travels });
  };

  function write(own: Own, kind: string): HTMLElement {
    const { line, wide } = signOf(kind), pitch = gap * 3.1, x = own.end + pitch * (wide > 1.2 ? 0.86 : 1);
    own.end = x + pitch * (wide - 1) * 0.8;
    const it = drawn(kind, own.strip);
    it.style.transform = `translate(${x}px, ${line * gap}px) scale(${gap / 10})`;
    own.notes.push({ it, end: own.end });
    return it;
  }
  /** The newest stands at the end; the others have moved on towards the conductor, fade there and are let go of. */
  function moveOn(own: Own, isStill: boolean): void {
    const to = own.wide - gap * 3.4 - own.end, from = own.at ?? to;
    own.at = to;
    own.strip.style.transform = `translateX(${to}px)`;
    own.notes = own.notes.filter(({ it, end }) => {
      const x = end + to;
      // By colour: see-through each would be a layer of its own.
      it.toggleAttribute('data-old', x < gap * 4);
      it.style.visibility = x < gap * 1.3 ? 'hidden' : '';
      if (x < -gap * 8) it.remove();
      return x >= -gap * 8;
    });
    if (!isStill) void run(own.strip, [{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }], { duration: 420, easing: settles });
  }
  function play(own: Own, kind: string): void {
    const note = write(own, kind), k = gap / 10;
    moveOn(own, false);
    void run(note.firstElementChild!, [{ transform: `translateY(${-14 / k}px)`, opacity: 0 }, { transform: 'translateY(0)', opacity: 1, offset: 0.45 }, { transform: `translateY(${-3 / k}px)`, offset: 0.65 }, { transform: 'translateY(0)' }], { duration: 420, easing: 'ease-out' });
    // The line it falls on swings like a string. All three end at once, for each end is a picture of the whole page.
    const at = `translateY(${Math.min(4, Math.round(signOf(kind).line)) * gap - 4}px)`;
    void run(own.string, [{ opacity: 0.9, transform: `${at} scaleY(1)` }, { transform: `${at} scaleY(-0.8)`, offset: 0.2 }, { transform: `${at} scaleY(0.6)`, offset: 0.4 }, { transform: `${at} scaleY(-0.35)`, offset: 0.62 }, { opacity: 0, transform: `${at} scaleY(0)` }], { duration: 420 });
  }
  /** A note goes from the baton to a staff, or back. */
  function send(own: Own, isBack: boolean): Promise<void> {
    const it = drawn('flag', air), k = gap / 9, end = [own.x + gap, own.y + 2 * gap] as const, near = [tip[0] - 8, tip[1] + 14] as const;
    const [a, b] = isBack ? [end, near] : [tip, end], high = 16 + Math.abs(a[1] - b[1]) * 0.14;
    it.dataset.new = '';
    it.style.opacity = '0';
    return run(it, Array.from({ length: 21 }, (_, n) => {
      const p = n / 20;
      return { transform: `translate(${mix(a[0], b[0], p)}px, ${mix(a[1], b[1], p) - high * 4 * p * (1 - p)}px) scale(${k}) rotate(${(isBack ? -1 : 1) * 16 * Math.sin(p * Math.PI * 2)}deg)`, opacity: clamp(Math.min(p, 1 - p) * 9) };
    }), { duration: 820, easing: travels }).then(() => it.remove());
  }
  const ownOf = (kid: Kid) => all.get(kid.figure.key)!;
  const drawing: Drawing = {
    rest: 1500,
    place(now, kids) {
      room = now;
      const { wide, step, middle, isSmall, isTray } = now;
      gap = Math.round(Math.min(isSmall ? 5 : 7, step * 0.082) * 2) / 2;
      const size = isTray ? (isSmall ? 38 : 70) : isSmall ? 48 : 112, left = isTray ? (isSmall ? 5 : 10) : 2, x = left + size * 1.13 + (isSmall ? 6 : 12);
      Object.assign(maestro.style, { transform: `translate(${left}px, ${middle - size / 2}px)`, width: `${size}px`, height: `${size}px` });
      maestro.style.setProperty('--logo', `${Math.max(12, Math.round(size * 0.2))}px`);
      tip = [left + size * 1.05, middle - size * 0.36];
      for (const kid of kids) {
        const { key } = kid.figure;
        if (!all.has(key)) {
          const it = make('div', 'drawn-staff', stands);
          it.innerHTML = '<i class="lines"></i><svg class="string" viewBox="0 0 100 8" preserveAspectRatio="none"><path d="M0 4Q50 -4 100 4Q50 12 0 4z"/></svg><div class="strip"></div><i class="final"></i>';
          const part = <Of extends Element>(name: string) => it.querySelector<Of & HTMLElement>(`.${name}`)!;
          all.set(key, { it, lines: part('lines'), strip: part('strip'), string: part('string'), bar: part('final'), notes: [], x: 0, y: 0, wide: 0, end: 0, at: null, laid: '' });
        }
        const own = ownOf(kid), y = kid.y - 2 * gap;
        Object.assign(own, { x, y });
        own.it.style.transform = `translate(${x}px, ${y}px)`;
        const laid = `${wide} ${x} ${gap}`;
        if (own.laid === laid) continue;
        Object.assign(own, { laid, wide: wide - x - 4, end: 0, at: null, notes: [] });
        Object.assign(own.it.style, { width: `${own.wide}px`, height: `${4 * gap + 1}px` });
        own.it.style.setProperty('--gap', `${gap}px`);
        own.strip.replaceChildren();
        // Whoever looks in later sees it too: that one waits for an answer, or has a rest.
        const { figure } = kid, now = isHeld(figure) ? ['hold'] : kid.heard.length === 0 && !isOver(figure) ? ['think'] : [];
        for (const kind of [...kid.heard.slice(-14), ...now]) write(own, kind);
        moveOn(own, true);
      }
      const ys = kids.map((kid) => kid.y - 2 * gap);
      bracket.hidden = ys.length < 2;
      if (ys.length > 1) Object.assign(bracket.style, { transform: `translate(${x - (isSmall ? 5 : 7)}px, ${Math.min(...ys) - 3}px)`, height: `${Math.max(...ys) - Math.min(...ys) + 4 * gap + 7}px` });
    },
    stand(kid) { ownOf(kid).it.dataset.is = kid.figure.is; },
    come(kid) {
      const own = ownOf(kid);
      beat();
      void run(own.lines, [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: 520, easing: settles });
      return send(own, false);
    },
    act: (kid) => play(ownOf(kid), kid.heard.at(-1)!),
    ask: (kid) => { play(ownOf(kid), 'hold'); return send(ownOf(kid), true).then(flashes); },
    answer: (kid) => { beat(); return send(ownOf(kid), false); },
    done(kid) {
      const own = ownOf(kid);
      drawing.stand(kid);
      void run(own.bar, [{ transform: 'scaleY(0)' }, { transform: 'scaleY(1)' }], { duration: 260, easing: settles });
      return send(own, true).then(beat);
    },
    leave(kid, isEnd) {
      const own = ownOf(kid);
      all.delete(kid.figure.key);
      own.it.remove();
      if (!isEnd) return Promise.resolve();
      return send(own, true).then(beat);
    },
    end() {
      const up = { duration: 1300, easing: travels };
      for (const [arm, turn] of [[baton, -26], [open, 24]] as const) void run(arm, [{ transform: 'rotate(0)' }, { transform: `rotate(${turn}deg)`, offset: 0.35 }, { transform: `rotate(${turn}deg)`, offset: 0.7 }, { transform: 'rotate(0)' }], up);
      void run(flash, [{ opacity: 0 }, { opacity: 0.7, offset: 0.3 }, { opacity: 0 }], up);
      const { wide, high } = room, k = gap / 9;
      ['flag', 'read', 'write', 'flag', 'search', 'read', 'flag', 'write'].forEach((kind, n) => {
        const it = drawn(kind, air), x = wide * (0.38 + 0.075 * n), y = high * (0.62 + 0.07 * ((n * 5) % 4));
        it.dataset.new = '';
        it.style.opacity = '0';
        void run(it, [{ transform: `translate(${x}px, ${y}px) scale(${k * 0.6})`, opacity: 0 }, { opacity: 1, offset: 0.3 }, { transform: `translate(${x + 10 * Math.sin(n * 2)}px, ${y - high * 0.5}px) scale(${k * 1.25}) rotate(${n % 2 ? 14 : -14}deg)`, opacity: 0 }], { duration: 1500, delay: n * 70, easing: settles }).then(() => it.remove());
      });
    },
  };
  return drawing;
}
