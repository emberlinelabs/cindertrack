import { isOver } from './figures.ts';
import { clamp, make, markOf, mix, settles, travels, type Drawing, type Kid, type Stage } from './stage.ts';
import './coal.css';

interface Own { coal: HTMLElement; flare: HTMLElement; path: SVGPathElement; points: { x: number; y: number }[]; long: number }
const svgOf = <Name extends keyof SVGElementTagNameMap>(name: Name) => document.createElementNS('http://www.w3.org/2000/svg', name);
let heats = 0;

/** Coals on cords: the chat is the largest, and what goes between it and the others runs along the cords as a light. */
export function createCoal({ host, leader, run }: Stage): Drawing {
  const all = new Map<string, Own>();
  const svg = host.appendChild(svgOf('svg'));
  svg.classList.add('drawn-cords');
  const heat = svg.appendChild(svgOf('radialGradient'));
  heat.id = `drawn-heat-${++heats}`;
  heat.setAttribute('gradientUnits', 'userSpaceOnUse');
  for (const [at, colour] of [['0.1', 'fire'], ['0.5', 'cord'], ['1', 'cord-low']] as const) {
    const stop = heat.appendChild(svgOf('stop'));
    stop.setAttribute('offset', at);
    stop.style.stopColor = `var(--${colour})`;
  }
  const air = make('div', '', host);
  const coals = make('div', '', host);
  const coalOf = (agent: string, isHouse: boolean) => {
    const coal = make('span', 'drawn-coal', coals);
    coal.toggleAttribute('data-house', isHouse);
    const flare = make('i', 'drawn-flare', coal);
    markOf(agent, coal);
    return { coal, flare };
  };
  const house = coalOf(leader.agent, true);
  const put = (coal: HTMLElement, x: number, y: number, size: number) => {
    coal.style.transform = `translate(${x}px, ${y}px)`;
    coal.style.setProperty('--size', `${size}px`);
  };

  function fly({ points, long }: Own, isBack: boolean, isBig: boolean): Promise<void> {
    const way = isBack ? points.toReversed() : points;
    let turned = 0;
    const frames = way.map((point, at) => {
      const [a, b] = at < way.length - 1 ? [point, way[at + 1]!] : [way[at - 1]!, point];
      let turn = Math.atan2(b.y - a.y, b.x - a.x);
      if (at > 0) while (Math.abs(turn - turned) > Math.PI) turn += turn < turned ? 2 * Math.PI : -2 * Math.PI;
      turned = turn;
      // Its tail comes out of the coal with it.
      return { transform: `translate(${point.x}px, ${point.y}px) rotate(${turn}rad)`, opacity: at === way.length - 1 ? 0 : clamp(((long * at) / (way.length - 1) - (isBig ? 26 : 8)) / 14) };
    });
    const light = make('i', 'drawn-light', air);
    light.toggleAttribute('data-big', isBig);
    // A straight tail on a short, bent cord would stick out of it.
    light.style.setProperty('--tail', `${Math.min(isBig ? 54 : 26, long * (isBig ? 0.32 : 0.2))}px`);
    return run(light, frames, { duration: isBig ? 900 : 1300, easing: travels }).then(() => light.remove());
  }
  const flares = (it: HTMLElement, isBig: boolean) => void run(it, [{ opacity: 0, transform: 'scale(0.7)' }, { opacity: isBig ? 0.95 : 0.55, offset: 0.25 }, { opacity: 0, transform: 'scale(1.1)' }], { duration: isBig ? 900 : 650, easing: settles });
  const flareOf = (kid: Kid | null) => (kid && all.get(kid.figure.key)?.flare) || house.flare;
  const stand = ({ figure: { key, is } }: Kid) => { const own = all.get(key)!; own.coal.dataset.is = own.path.dataset.is = is; };

  return {
    rest: 1500,
    place({ wide, step, middle, isSmall, isTray }, kids) {
      const size = step < 46 ? 24 : isTray ? 28 : 32, big = isSmall ? (isTray ? 34 : 46) : isTray ? 42 : 58;
      const x = wide - size / 2 - 2, from = { x: isTray ? big / 2 + 14 : big / 2 + (isSmall ? 2 : 24), y: middle };
      put(house.coal, from.x, from.y, big);
      house.coal.style.setProperty('--live', String(Math.min(5, kids.filter(({ figure }) => !isOver(figure)).length)));
      for (const [name, value] of [['cx', from.x], ['cy', from.y], ['r', wide - from.x]] as const) heat.setAttribute(name, String(value));
      for (const kid of kids) {
        const { key, agent } = kid.figure;
        if (!all.has(key)) {
          const path = svg.appendChild(svgOf('path'));
          path.style.setProperty('--heat-here', `url(#${heat.id})`);
          all.set(key, { ...coalOf(agent, false), path, points: [], long: 0 });
          stand(kid);
        }
        const own = all.get(key)!, start = kid.from ? { x, y: kid.from.y } : from;
        put(own.coal, x, kid.y, size);
        const way = kid.from ? `M${x},${start.y} C${x - size * 1.5},${start.y} ${x - size * 1.5},${kid.y} ${x},${kid.y}` : `M${start.x},${start.y} C${mix(start.x, x, 0.62)},${start.y} ${mix(start.x, x, 0.5)},${kid.y} ${x},${kid.y}`;
        if (own.path.getAttribute('d') === way) continue;
        own.path.setAttribute('d', way);
        // Measured once for each place, never while something moves.
        own.long = own.path.getTotalLength();
        own.points = Array.from({ length: 25 }, (_, n) => own.path.getPointAtLength((own.long * n) / 24));
      }
    },
    stand,
    come: (kid) => { const own = all.get(kid.figure.key)!; return fly(own, false, true).then(() => flares(own.flare, true)); },
    act(kid) { const own = all.get(kid.figure.key)!; flares(own.flare, false); void fly(own, true, false); },
    ask: (kid) => { stand(kid); return fly(all.get(kid.figure.key)!, true, true).then(() => flares(flareOf(kid.from), false)); },
    answer: (kid) => { const own = all.get(kid.figure.key)!; return fly(own, false, true).then(() => flares(own.flare, true)); },
    done: (kid) => { stand(kid); return fly(all.get(kid.figure.key)!, true, true).then(() => flares(flareOf(kid.from), true)); },
    leave(kid, isEnd) {
      const own = all.get(kid.figure.key)!;
      all.delete(kid.figure.key);
      own.coal.remove();
      if (!isEnd) { own.path.remove(); return Promise.resolve(); }
      own.path.dataset.is = 'done';
      return fly(own, true, true).then(() => { own.path.remove(); flares(flareOf(kid.from), true); });
    },
    end: () => flares(house.flare, true),
  };
}
