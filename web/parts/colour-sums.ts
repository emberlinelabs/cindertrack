/** Hue from 0 to 360, how full it is and how bright, both from 0 to 1. */
export interface Hue { hue: number; full: number; bright: number }

/** Three or six signs, with or without their hash, as the six with it; null: it is no colour. */
export function hexIn(text: string): string | null {
  const [, short, long] = /^#?(?:([\da-f]{3})|([\da-f]{6}))$/i.exec(text.trim()) ?? [];
  return short ? `#${[...short].map((one) => one + one).join('')}`.toLowerCase() : long ? `#${long}`.toLowerCase() : null;
}

export function hueOf(hex: string): Hue {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255) as [number, number, number];
  const most = Math.max(red, green, blue);
  const span = most - Math.min(red, green, blue);
  const sixth = span === 0 ? 0 : most === red ? ((green - blue) / span + 6) % 6 : most === green ? (blue - red) / span + 2 : (red - green) / span + 4;
  return { hue: sixth * 60, full: most === 0 ? 0 : span / most, bright: most };
}

export function hexOf({ hue, full, bright }: Hue): string {
  const part = (at: number) => {
    const place = (at + hue / 60) % 6;
    return Math.round(255 * (bright - bright * full * Math.max(0, Math.min(place, 4 - place, 1)))).toString(16).padStart(2, '0');
  };
  return `#${part(5)}${part(3)}${part(1)}`;
}
