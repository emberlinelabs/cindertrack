import type { Size, WindowLine } from '../../protocol/browser.ts';
import type { Extent } from './point.ts';

/** `fit`: as large as the place it stands in. The others are what a design is tried in. */
export type Mode = 'fit' | 'phone' | 'tablet' | 'desk';
export const modes: Mode[] = ['fit', 'phone', 'tablet', 'desk'];
const fixed: Record<Exclude<Mode, 'fit'>, Extent & { phone: boolean }> = {
  phone: { width: 390, height: 844, phone: true },
  tablet: { width: 820, height: 1180, phone: true },
  desk: { width: 1280, height: 800, phone: false },
};

const between = (least: number, most: number, value: number) => Math.min(most, Math.max(least, value));

/**
 * The size a page is to have. Null as the mode: as it is, for a window of the agent, which tries it in a size of its own; only the dots are
 * then as many as this screen can show.
 */
export function sizeOf(mode: Mode | null, line: Pick<WindowLine, 'size'>, { box, zoom, dots, isPhone }: { box: Extent; zoom: number; dots: number; isPhone: boolean }): Size {
  const { width, height, phone } = mode === null ? line.size : mode === 'fit' ? { ...box, phone: isPhone } : fixed[mode];
  const page = { width: Math.round(between(200, 3000, width)), height: Math.round(between(200, 3000, height)) };
  const scale = Math.min(box.width / page.width, box.height / page.height) * zoom;
  // In quarters: each other number of dots draws the page anew.
  return { ...page, phone, density: between(1, 2, Math.ceil(dots * scale * 4) / 4) };
}

/** An address as one reads it: without what goes without saying. */
export const short = (address: string): string => (address === 'about:blank' ? '' : address.replace(/^https:\/\//, '').replace(/^http:\/\/(?=(?:localhost|127\.|\[::1\]))/, '').replace(/^((?:http:\/\/)?[^/?#]+)\/$/, '$1'));
