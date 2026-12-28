import type { SettingValues } from '../../protocol/services.ts';
import { t } from '../words/words.ts';
import { fetchShape, type Shape } from './shape.ts';

/** `inline`: everything in the chat. `beside`: the work stands beside it. */
export type Layout = 'inline' | 'beside' | 'track';
/** `computer` follows what the computer or the phone is set to. */
export type Look = 'day' | 'night' | 'computer';
/** One of `styles/palettes.css` or `styles/shape-palettes.css`; `cinder` is ours and stands in `styles/tokens.css`. */
export type Palette = SettingValues['palette'];
export type Size = 'small' | 'normal' | 'large';
/** What the app says, what a person or an agent wrote, and code. */
export type Place = 'app' | 'talk' | 'code';
/** For each place the id of one of `faces`, the name of one on this device, or nothing for ours. The talk without one is written like the app. */
export type Fonts = Record<Place, string>;
/** What is said in a chat, by itself. */
export interface Talk { size: SettingValues['talk-size']; space: SettingValues['talk-space']; width: SettingValues['talk-width'] }
/** Of a file in the editor. */
export interface CodeLook { size: Size; lines: boolean; wrap: boolean }
export interface Worn { layout: Layout; look: Look; palette: Palette; shape: Shape; size: Size; talk: Talk; fonts: Fonts; code: CodeLook }

export type WornValues = Pick<SettingValues, 'layout' | 'colours' | 'palette' | 'shape' | 'startScene' | 'text-size' | `talk-${keyof Talk}` | `font-${Place}` | `code-${keyof CodeLook}`>;
export const wornBy = (values: WornValues): Worn => ({
  layout: values.layout, look: values.colours, palette: values.palette, shape: values.shape, size: values['text-size'],
  talk: { size: values['talk-size'], space: values['talk-space'], width: values['talk-width'] },
  fonts: { app: values['font-app'], talk: values['font-talk'], code: values['font-code'] },
  code: { size: values['code-size'], lines: values['code-lines'], wrap: values['code-wrap'] },
});

export interface Face {
  id: string;
  name: string;
  for: readonly Place[];
}
const words = ['app', 'talk'] as const;
const code = ['code'] as const;
export const faces: readonly Face[] = [
  { id: 'geist', name: 'Geist', for: words },
  { id: 'hanken-grotesk', name: 'Hanken Grotesk', for: words },
  { id: 'system', get name() { return t('frame.systemFace'); }, for: words },
  { id: 'geist-mono', name: 'Geist Mono', for: code },
  { id: 'reddit-mono', name: 'Reddit Mono', for: code },
  { id: 'google-sans-code', name: 'Google Sans Code', for: code },
  { id: 'system-mono', get name() { return t('frame.systemFace'); }, for: code },
];
const system: Record<string, string> = { system: 'system-ui', 'system-mono': 'ui-monospace, Menlo, Consolas, monospace' };

/** A name as CSS may hear it: a person types it, so nothing in it may end the string or the rule. */
const quoted = (name: string) => `"${name.replaceAll(/["'\\;{}<>\p{C}]/gu, '').trim().slice(0, 80)}"`;
/** How a face is written in `font-family`, to show its name in itself. */
export const familyOf = (font: string): string => system[font] ?? quoted(faces.find(({ id }) => id === font)?.name ?? font);

/** Whether this device has a face of that name. Safari shows a page only those that came with the computer. */
export function isThere(name: string): boolean {
  if (quoted(name) === '""') return false;
  const draw = document.createElement('canvas').getContext('2d');
  if (!draw) return true;
  const width = (family: string) => {
    draw.font = `72px ${family}`;
    return draw.measureText('mmmmmmmmmmlli WQ 0123').width;
  };
  // One that is not there is drawn in the one behind it, and those three differ.
  return ['monospace', 'serif', 'sans-serif'].some((behind) => width(`${quoted(name)}, ${behind}`) !== width(behind));
}

const storedAs = 'cindertrack.root';
let worn: Worn = { layout: 'inline', look: 'computer', palette: 'cinder', shape: 'cinder', size: 'normal', talk: { size: 'normal', space: 'normal', width: 'normal' }, fonts: { app: '', talk: '', code: '' }, code: { size: 'small', lines: true, wrap: false } };

/** What the root of the page has to say for the styles to follow; null takes it away. */
function rootOf({ layout, look, palette, shape, size, talk, fonts, code }: Worn): Record<string, string | null> {
  const own = (['app', 'talk', 'code'] as const).flatMap((place) => {
    const font = fonts[place].trim();
    const isOurs = faces.some(({ id }) => id === font);
    if (!font || (!isOurs && !isThere(font))) return [];
    // One that is not of our files may be drawn very large or very small for its size. Never for ours: a browser reckons this for each file, and
    // the one with the Vietnamese letters has no "0" to be measured by.
    const fit = isOurs && font !== 'system-mono' ? [] : [`--fit-${place}: ${place === 'code' ? 'ch-width 0.6' : '0.5'}`];
    return [`--own-${place}: ${familyOf(font)},`, ...fit];
  });
  const other = (value: string, usual = 'normal') => (value === usual ? null : value);
  return {
    'data-layout': layout, 'data-look': other(look, 'computer'), 'data-palette': other(palette, 'cinder'), 'data-size': other(size),
    'data-talk-size': other(talk.size), 'data-talk-space': other(talk.space), 'data-talk-width': other(talk.width),
    // An older core on another computer knows nothing of them.
    'data-shape': other(shape ?? 'cinder', 'cinder'),
    'data-code-size': other(code.size ?? 'small', 'small'), 'data-code-lines': code.lines === false ? 'off' : null, style: own.length > 0 ? own.join('; ') : null,
  };
}

/** The bars a phone puts around the page have the colour of what one reads on. */
function colourBars(): void {
  const ground = document.body && getComputedStyle(document.body).backgroundColor;
  if (ground) for (const bar of document.querySelectorAll('meta[name="theme-color"]')) bar.setAttribute('content', ground);
}

type Part = Partial<Omit<Worn, 'fonts'>> & { fonts?: Partial<Fonts> };
const over = (below: Worn, part: Part): Worn => ({ ...below, ...part, fonts: { ...below.fonts, ...part.fonts } });
/** What is tried on over the worn one, and both together: that is what stands on the screen. */
let tried: Part = {};
let shown = worn;

const listeners = new Set<() => void>();
export const wornNow = (): Worn => shown;
export function onWorn(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}
function tell(): void {
  colourBars();
  for (const listener of listeners) listener();
}
function put(root: Record<string, string | null>): void {
  // `keyboard.ts` writes into the same attribute, and settings come again after every new line, also while somebody types.
  const keyboard = document.documentElement.style.getPropertyValue('--keyboard');
  for (const [name, value] of Object.entries(root)) {
    if (value === null) document.documentElement.removeAttribute(name);
    else document.documentElement.setAttribute(name, value);
  }
  if (keyboard) document.documentElement.style.setProperty('--keyboard', keyboard);
  tell();
  // Whoever reads a colour out of the page reads it again once it is there.
  void fetchShape(root['data-shape'], root['data-palette'])?.then(tell);
}

/** Shows a look while a person tries it, and keeps nothing of it; without one what is worn is back. */
export function tryOn(part: Part = {}): void {
  tried = part;
  shown = over(worn, tried);
  put(rootOf(shown));
}

/** Puts it on, at once and for the next opening: `public/first.js` sets the same before anything is drawn. */
export function wear(part: Part): void {
  worn = over(worn, part);
  shown = over(worn, tried);
  const root = rootOf(worn);
  put(rootOf(shown));
  try {
    localStorage.setItem(storedAs, JSON.stringify(root));
  } catch {
    // Full or forbidden: then the next opening begins in ours.
  }
}
