import type { Shape } from './shape.ts';

/**
 * Where the sheet of each shape is. By itself, and fetched by `shape.ts`: even their names would weigh on the first page of all who wear ours.
 * The file has the name one reads; the id is what is kept of a choice, so it stays.
 */
const sheets: Record<Exclude<Shape, 'cinder'>, () => Promise<unknown>> = {
  affect: () => import('../shapes/linen.css'),
  assistant: () => import('../shapes/paper.css'),
  kokonut: () => import('../shapes/shell.css'),
  shadcn: () => import('../shapes/pebble.css'),
  cult: () => import('../shapes/prism.css'),
  pierre: () => import('../shapes/ink.css'),
  aion: () => import('../shapes/mist.css'),
};

const coloursOf = (palette: string | null | undefined) =>
  !palette || palette === 'cinder' ? null : palette in sheets ? import('../styles/shape-palettes.css') : import('../styles/palettes.css');

export const fetchSheets = ([shape, palette]: (string | null | undefined)[]): Promise<unknown> =>
  Promise.all([sheets[shape as keyof typeof sheets]?.(), import('../styles/shape-lines.css'), coloursOf(palette)]);
