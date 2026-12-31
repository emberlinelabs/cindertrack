import { beastOf, type Beast } from './beasts.ts';
import { isOver, type Figure } from './figures.ts';
import { blend, curve, even, ink, reached, smooth, type Point } from './hand.ts';
import { clamp, make, settles, travels, type Drawing, type Kid, type Room, type Stage } from './stage.ts';
import './line.css';

/** The ink of what is one line with the chat, that of an eye, and the badges. */
const inks = { day: { dark: '#23201d', yes: '#17945a', no: '#df2b2b' }, night: { dark: '#f3efe6', yes: '#1f9d62', no: '#e5484d' } };
const eyeInk = '#23201d';
/** The pictures of a gait, then one that looks back and one asleep. */
const gait = 8, back = 8, asleep = 9, pictures = 10;
const sharp = 2;

interface Body {
  it: HTMLElement; window: HTMLElement; strip: HTMLCanvasElement | null;
  beast: Beast; line: string; tint: string;
  /** How large its animal is, and how thick a hand draws it. */
  k: number; unit: number;
  wide: number; high: number; x: number; y: number; left: number; top: number;
  size: string;
}
interface Own extends Body { stamp: HTMLElement; thread: HTMLCanvasElement | null; over: HTMLCanvasElement | null; course: Point[]; way: Point[]; seed: number; drawn: number; isBorn: boolean; laid: string }

function canvasOf(wide: number, high: number, look = ''): HTMLCanvasElement {
  const it = make('canvas', look);
  Object.assign(it, { width: Math.ceil(wide * sharp), height: Math.ceil(high * sharp) });
  Object.assign(it.style, { width: `${wide}px`, height: `${high}px` });
  return it;
}
function eyes(ctx: CanvasRenderingContext2D, two: Point[], look: readonly [number, number], lid: number, tint: string, size: number): void {
  for (const [x, y] of two.toReversed()) {
    const r = 14 * size;
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.fillStyle = '#fff'; ctx.fill();
    ctx.save(); ctx.clip();
    ctx.beginPath(); ctx.arc(x + look[0] * 6 * size, y + look[1] * 6 * size, 7.4 * size, 0, 7); ctx.fillStyle = eyeInk; ctx.fill();
    if (lid) { ctx.fillStyle = tint; ctx.fillRect(x - r - 2, y - r - 2, 2 * r + 4, 2 * r * lid + 2); ctx.fillStyle = eyeInk; ctx.fillRect(x - r - 2, y - r + 2 * r * lid - 1, 2 * r + 4, 4 * size); }
    ctx.restore();
    ctx.beginPath(); ctx.arc(x, y, r, 0, 7); ctx.lineWidth = 5 * size; ctx.strokeStyle = eyeInk; ctx.stroke();
  }
}
interface Pose { x: number; step?: number; boil?: number; /** How much of its line is drawn. */ reach?: number; look?: readonly [number, number]; lid?: number }
function animal(ctx: CanvasRenderingContext2D, { beast, k, unit, y, line, tint }: Body, { x, step = 0, boil = 0, reach = 1, look = [0.6, 0], lid = 0 }: Pose): void {
  const its = beast.pose(step), up = beast.isOver ? -1 : 1;
  const at = ([a, b, isCorner]: Point): Point => [(x + a * k) / unit, (y - (b + (its.up ?? 0) * 0.5) * k * up) / unit, isCorner];
  ctx.save();
  ctx.scale(unit, unit);
  const all = curve(its.line.map(at));
  if (reach >= 0.94) {
    ctx.globalAlpha = clamp((reach - 0.94) / 0.06);
    ctx.fillStyle = tint;
    ctx.beginPath();
    for (const [a, b] of all) ctx.lineTo(a + 6, b + 5);
    ctx.fill();
    ctx.globalAlpha = 1;
  }
  const isWhole = reach >= 1;
  ink(ctx, all, { width: 13, color: line, seed: 11, boil, to: isWhole ? all.length - 1 : reached(all, reach), tail: 0, tip: isWhole ? 0 : 20, at: 5000 });
  if (isWhole) {
    for (const more of its.more ?? []) ink(ctx, curve(more.map(at)), { width: 11, color: line, seed: 12, boil, at: 6000 });
    eyes(ctx, its.eyes.map(at), beast.isOver ? [look[0], -look[1]] : look, lid, tint, 1.12);
  }
  ctx.restore();
}

/** Each chat an animal, and the largest leads the others on threads. What is done is one line with it. */
export function createLine(stage: Stage): Drawing {
  const { host, leader, isNight, run, grow } = stage;
  const look = isNight ? 'night' : 'day';
  const { dark, yes, no } = inks[look];
  const all = new Map<string, Own>();
  const threads = make('div', '', host);
  const beasts = make('div', '', host);
  const air = make('div', '', host);
  let room: Room;
  let mouth: [number, number] = [0, 0];

  const bodyOf = (agent: string, isHolder: boolean): Body => {
    const beast = beastOf(agent), it = make('div', 'drawn-beast', beasts), [line, tint] = beast[look];
    return { it, window: make('div', 'drawn-window', it), strip: null, beast, line: isHolder ? dark : line, tint, k: 0, unit: 0, wide: 0, high: 0, x: 0, y: 0, left: 0, top: 0, size: '' };
  };
  const holder = bodyOf(leader.agent, true);

  function badge(size: number, is: Figure['is']): HTMLCanvasElement {
    const it = canvasOf(size, size, 'drawn-badge'), ctx = it.getContext('2d')!, k = (size * sharp) / 150;
    ctx.scale(k, k);
    ctx.beginPath(); ctx.arc(75, 75, 62, 0, 7); ctx.fillStyle = is === 'done' ? yes : is === 'failed' ? no : '#6f737b'; ctx.fill();
    ink(ctx, curve(Array.from({ length: 24 }, (_, n): Point => { const a = -1.9 + (n / 23) * 6.6, r = 62 * (1 + 0.003 * n); return [75 + Math.cos(a) * r, 75 + Math.sin(a) * r]; }), 6), { width: 11, color: dark, seed: 95, tail: 10, tip: 14 });
    const strokes: Point[][] = is === 'done' ? [[[44, 76], [65, 99, true], [108, 48]]] : is === 'stopped' ? [[[46, 75], [104, 75]]] : [[[50, 50], [100, 100]], [[100, 49], [50, 101]]];
    for (const one of strokes) ink(ctx, curve(one, 3), { width: 17, color: '#fff', seed: 97, tail: 8, tip: 8 });
    return it;
  }
  function size(body: Body, k: number, unit: number): void {
    const { beast: { box: [left, right, down, up], isOver } } = body;
    Object.assign(body, { k, unit, wide: Math.ceil((right - left) * k), high: Math.ceil((up - down) * k), x: -left * k, y: isOver ? -down * k : up * k });
    Object.assign(body.window.style, { width: `${body.wide}px`, height: `${body.high}px` });
  }
  const put = (body: Body, left: number, top: number) => { Object.assign(body, { left, top }); body.it.style.transform = `translate(${left}px, ${top}px)`; };
  /** Side by side, painted once: to move it, the strip is moved behind its window. */
  function strip(body: Body): void {
    const size = `${body.k} ${body.unit}`;
    if (body.size === size) return;
    body.size = size;
    const was = body.strip?.style.transform ?? '';
    body.strip?.remove();
    body.strip = canvasOf(body.wide * pictures, body.high);
    body.strip.style.transform = was;
    body.window.append(body.strip);
    const ctx = body.strip.getContext('2d')!;
    ctx.scale(sharp, sharp);
    for (let n = 0; n < pictures; n++) animal(ctx, body, { x: body.x + n * body.wide, step: n < gait ? n / gait : 0, boil: n, ...(n === back && { look: [-1, 0.1] as const }), ...(n === asleep && { lid: 0.86, look: [0, 0.4] as const }) });
  }
  const show = (body: Body, n: number) => { if (body.strip) body.strip.style.transform = `translateX(${-n * body.wide}px)`; };
  const walk = (body: Body, ms: number, times = 1) => (body.strip ? run(body.strip, [{ transform: 'translateX(0)' }, { transform: `translateX(${-gait * body.wide}px)` }], { duration: ms, iterations: times, easing: `steps(${gait})` }) : Promise.resolve());
  const bodyFrom = (kid: Kid | null): Body => (kid && all.get(kid.figure.key)) || holder;
  const nod = (kid: Kid | null) => void walk(bodyFrom(kid), 460);

  function paint(own: Own, part: number): void {
    own.drawn = part;
    const { thread, unit, course, line, seed } = own;
    if (!thread || !part) return;
    const ctx = thread.getContext('2d')!, end = course.length - 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, thread.width, thread.height);
    ctx.scale(sharp * unit, sharp * unit);
    ink(ctx, course, { width: 13, color: (i) => blend(dark, line, smooth((i / end - 0.04) / 0.42)), seed, to: Math.round(end * part), tail: 0, tip: part < 1 ? 24 : 0 });
  }
  /** The whole of it in the ink of the chat, laid over its own. */
  function close(own: Own): void {
    if (own.over) return;
    own.over = canvasOf(room.wide, room.high, 'drawn-thread');
    threads.append(own.over);
    const ctx = own.over.getContext('2d')!;
    ctx.scale(sharp * own.unit, sharp * own.unit);
    ink(ctx, own.course, { width: 14, color: dark, seed: own.seed, tail: 0, tip: 0 });
  }
  function lay(kid: Kid, own: Own): void {
    const { wide, high, step, isSmall } = room, { beast } = own, [left, right, down, up] = beast.box;
    size(own, Math.min(0.24, (step * 0.68) / (up - down), (isSmall ? 42 : 80) / (right - left)), isSmall ? 0.15 : 0.19);
    put(own, wide - own.wide - 2, kid.y - own.high / 2);
    const [tx, ty] = beast.pose(0).line[0]!, over = beast.isOver ? -1 : 1;
    const to: Point = [own.left + own.x + tx * own.k, own.top + own.y - ty * own.k * over];
    const caller = kid.from && all.get(kid.from.figure.key);
    const [x, y] = caller ? [caller.left + caller.x, caller.top + caller.high * 0.7] : mouth, [dx, dy] = [to[0] - x, to[1] - y];
    const wave = isSmall ? 2 : 6;
    const through: Point[] = caller ? [[x, y], [Math.min(x, to[0]) - 12, y + dy * 0.45], [to[0] - 7, to[1] + 1.5 * over], to]
      : [[x, y], [x + dx * 0.3, y + dy * 0.1 + wave], [x + dx * 0.64, y + dy * 0.78 - wave * 0.6], [to[0] - Math.min(9, Math.abs(dx) * 0.12), to[1] + 1.5 * over], to];
    const laid = JSON.stringify([through, high, wide]);
    if (own.isBorn) strip(own);
    if (own.laid === laid) return;
    own.laid = laid;
    own.course = curve(through.map(([a, b]): Point => [a / own.unit, b / own.unit]), 5);
    own.way = even(own.course, 25).map(([a, b]) => [a * own.unit, b * own.unit]);
    own.thread?.remove();
    own.over?.remove();
    own.over = null;
    own.thread = canvasOf(wide, high, 'drawn-thread');
    own.thread.style.transformOrigin = `${x}px ${y}px`;
    threads.append(own.thread);
    own.stamp.style.transform = `translate(${own.wide * 0.24}px, ${beast.isOver ? own.high - 5 : Math.max(5, own.high * 0.2)}px)`;
    paint(own, own.isBorn ? 1 : own.drawn);
    if (own.isBorn && kid.figure.is === 'done') close(own);
  }
  /** Something runs along the thread: a pair of eyes that asks or answers, or the badge of a result. */
  function send({ way }: Own, isBack: boolean, badged: HTMLCanvasElement | null): Promise<void> {
    const it = make('i', 'drawn-mail', air);
    if (badged) it.append(badged);
    else {
      const two = it.appendChild(canvasOf(20, 12)), ctx = two.getContext('2d')!;
      ctx.scale(sharp * 0.36, sharp * 0.36);
      eyes(ctx, [[17, 16], [38, 16]], [isBack ? -0.8 : 0.8, 0], 0, '#fff', 0.95);
    }
    const course = isBack ? way.toReversed() : way;
    return run(it, course.map(([x, y], at) => ({ transform: `translate(${x}px, ${y - 1}px)`, opacity: at === 0 || at === course.length - 1 ? 0 : 1 })), { duration: 950, easing: travels }).then(() => it.remove());
  }
  const ownOf = (kid: Kid) => all.get(kid.figure.key)!;
  const sealed = (kid: Kid, own: Own) => { if (own.stamp.childElementCount === 0) own.stamp.append(badge(18, kid.figure.is)); };

  const drawing: Drawing = {
    rest: 1500,
    place(now, kids) {
      room = now;
      const { isSmall, isTray, middle } = now, [left, right, , up] = holder.beast.box, [mx, my] = holder.beast.mouth;
      const k = (isTray ? (isSmall ? 38 : 66) : isSmall ? 50 : 112) / (right - left);
      size(holder, k, isSmall ? 0.17 : isTray ? 0.21 : 0.29);
      put(holder, isTray ? 8 : 0, middle - (holder.beast.isOver ? holder.high / 2 : (up - my) * k));
      mouth = [holder.left + holder.x + mx * k, holder.top + (holder.beast.isOver ? holder.y + my * k : holder.y - my * k)];
      strip(holder);
      for (const kid of kids) {
        const { key, agent } = kid.figure;
        if (!all.has(key)) {
          const body = bodyOf(agent, false);
          all.set(key, { ...body, stamp: make('i', 'drawn-stamp', body.it), thread: null, over: null, course: [], way: [], seed: 20 + all.size, drawn: 0, isBorn: false, laid: '' });
        }
        lay(kid, all.get(key)!);
      }
    },
    stand(kid) {
      const own = ownOf(kid), { is } = kid.figure, isEnd = isOver(kid.figure);
      if (!own.isBorn) { own.isBorn = true; paint(own, 1); strip(own); }
      show(own, isEnd ? asleep : is === 'asks' || is === 'waits' ? back : 0);
      if (isEnd) { sealed(kid, own); if (is === 'done') close(own); }
      else { own.stamp.replaceChildren(); own.over?.remove(); own.over = null; }
    },
    async come(kid) {
      const own = ownOf(kid);
      nod(kid.from);
      await grow(620, (part) => paint(own, part));
      own.strip?.remove();
      own.strip = own.window.appendChild(canvasOf(own.wide, own.high));
      const ctx = own.strip.getContext('2d')!;
      ctx.scale(sharp, sharp);
      await grow(640, (reach) => {
        ctx.clearRect(0, 0, own.wide, own.high);
        animal(ctx, own, { x: own.x, reach });
      });
      own.size = '';
    },
    act(kid) {
      const own = ownOf(kid), far = Math.max(20, own.way.at(-1)![0] - own.way[0]![0]), on = room.isSmall ? 2 : 5, options = { duration: 1080, easing: travels };
      void walk(own, 540, 2);
      void run(own.window, [{ transform: 'translateX(0)' }, { transform: `translateX(${on}px)`, offset: 0.4 }, { transform: 'translateX(0)' }], options);
      if (own.thread && !kid.from) void run(own.thread, [{ transform: 'scaleX(1)' }, { transform: `scaleX(${1 + on / far})`, offset: 0.4 }, { transform: 'scaleX(1)' }], options);
    },
    ask: (kid) => { drawing.stand(kid); return send(ownOf(kid), true, null).then(() => nod(kid.from)); },
    answer: (kid) => { nod(kid.from); return send(ownOf(kid), false, null); },
    async done(kid) {
      const own = ownOf(kid);
      show(own, asleep);
      sealed(kid, own);
      void run(own.stamp.firstElementChild!, [{ opacity: 0, transform: 'scale(1.9) rotate(-14deg)' }, { opacity: 1, transform: 'scale(1)' }], { duration: 200, easing: settles });
      await send(own, true, badge(16, kid.figure.is));
      nod(kid.from);
    },
    async leave(kid, isEnd) {
      const own = ownOf(kid);
      all.delete(kid.figure.key);
      own.it.remove();
      // Of one that has no chat nobody tells how it ended.
      if (isEnd) await send(own, true, isOver(kid.figure) ? badge(16, kid.figure.is) : null);
      own.thread?.remove();
      own.over?.remove();
      if (isEnd) nod(kid.from);
    },
    end() {
      nod(null);
      const colours = [...new Set([...all.values()].map(({ line }) => line))];
      for (let n = 0; n < 10; n++) {
        const ray = make('i', 'drawn-ray', air), at = `translate(${mouth[0]}px, ${mouth[1]}px) rotate(${n * 36 + 18}deg)`;
        ray.style.background = colours[n % colours.length]!;
        void run(ray, [{ opacity: 0, transform: `${at} translateX(8px) scaleX(0.3)` }, { opacity: 1, offset: 0.35, transform: `${at} translateX(18px) scaleX(1)` }, { opacity: 0, transform: `${at} translateX(40px) scaleX(0.4)` }], { duration: 620, easing: settles }).then(() => ray.remove());
      }
    },
  };
  return drawing;
}
