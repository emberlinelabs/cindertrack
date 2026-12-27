/** What the tests know of colour: what a palette holds, how well one thing is read on another, who sees two as one. */
export type Colour = [lightness: number, chroma: number, hue: number];
export type Palette = Record<string, [day: Colour, night: Colour]>;

const colour = String.raw`oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)`;
const pair = new RegExp(String.raw`--([\w-]+):\s*light-dark\(${colour}, ${colour}\)`, 'g');

/** As `color-mix(in oklab, from, to share)` reckons it. */
function mixed(from: Colour, to: Colour, share: number): Colour {
  const [a, b] = [from, to].map(([lightness, chroma, hue]) => [lightness, chroma * Math.cos((hue * Math.PI) / 180), chroma * Math.sin((hue * Math.PI) / 180)]) as [Colour, Colour];
  const [lightness, x, y] = a.map((part, at) => part + (b[at]! - part) * share) as Colour;
  return [lightness, Math.hypot(x, y), ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360];
}

/** Every block that sets a ground. What a palette leaves out it has from the first one. */
export function palettesIn(...texts: string[]): { id: string; own: Palette; palette: Palette }[] {
  const found: { id: string; own: Palette; palette: Palette }[] = [];
  for (const block of texts.join('\n').split('}')) {
    const own: Palette = {};
    for (const [, name, ...parts] of block.matchAll(pair)) {
      const [a, b, c, d, e, f] = parts.map(Number) as [number, number, number, number, number, number];
      own[name!] = [[a, b, c], [d, e, f]];
    }
    if (own.ground) found.push({ id: /\[data-palette="(\w+)"\]/.exec(block)?.[1] ?? '', own, palette: { ...found[0]?.own, ...own } });
  }
  // The ground of a line at work is made of two others, as strong as one number says; by day a little less.
  const heat = Number(/--heat: ([\d.]+)%;/.exec(texts.join('\n'))?.[1]) / 100;
  for (const { palette } of found) palette.glow = [mixed(palette.low![0], palette.cord![0], heat * 0.75), mixed(palette.low![1], palette.cord![1], heat)];
  return found;
}

type Rgb = [red: number, green: number, blue: number];
/** Linear sRGB from OKLCH; what a screen cannot show is cut. */
function linear([lightness, chroma, hue]: Colour): Rgb {
  const [a, b] = [chroma * Math.cos((hue * Math.PI) / 180), chroma * Math.sin((hue * Math.PI) / 180)];
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const shown = (part: number) => Math.min(1, Math.max(0, part));
  return [shown(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), shown(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), shown(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

/** WCAG 2. */
export function contrast(...colours: [Colour, Colour]): number {
  const both = colours.map((one) => { const [red, green, blue] = linear(one); return 0.2126 * red + 0.7152 * green + 0.0722 * blue + 0.05; });
  return Math.max(...both) / Math.min(...both);
}

export type Eyes = 'all' | 'no-green' | 'no-red';
/** What reaches people without one of the three cones (Machado and others, 2009, all of it gone), on linear sRGB. */
const seenBy: Record<Exclude<Eyes, 'all'>, Rgb[]> = {
  'no-green': [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
  'no-red': [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
};
function seen(one: Colour, eyes: Eyes): Rgb {
  const light = linear(one);
  const [red, green, blue] = eyes === 'all' ? light : (seenBy[eyes].map((row) => Math.max(0, row[0] * light[0] + row[1] * light[1] + row[2] * light[2])) as Rgb);
  const l = Math.cbrt(0.4122214708 * red + 0.5363325363 * green + 0.0514459929 * blue);
  const m = Math.cbrt(0.2119034982 * red + 0.6806995451 * green + 0.1073969566 * blue);
  const s = Math.cbrt(0.0883024619 * red + 0.2817188376 * green + 0.6299787005 * blue);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}
/** How far two colours lie apart in OKLab: 0.02 is seen side by side, 0.05 at a glance. */
export function apart(a: Colour, b: Colour, eyes: Eyes = 'all'): number {
  const [one, other] = [seen(a, eyes), seen(b, eyes)];
  return Math.hypot(one[0] - other[0], one[1] - other[1], one[2] - other[2]);
}
