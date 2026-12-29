import { randomInt } from 'node:crypto';

// No two of them, in either list, begin alike or are fewer than three letters apart. They are the same in every language: one reads them on two screens, which may speak two.
export const firsts = [
  'amber', 'brave', 'calm', 'crisp', 'dusty', 'early', 'gentle', 'golden', 'happy', 'hollow', 'icy', 'jolly', 'lazy', 'little', 'lucky', 'marble',
  'noble', 'olive', 'orange', 'paper', 'plain', 'polar', 'proud', 'purple', 'quiet', 'rapid', 'royal', 'salty', 'scarlet', 'silent', 'sleepy', 'smooth',
  'snowy', 'solid', 'steady', 'stormy', 'swift', 'tender', 'turquoise', 'velvet', 'violet', 'wild', 'copper', 'cosmic', 'distant', 'electric', 'fancy', 'foggy',
  'frozen', 'giant', 'humble', 'indigo', 'magic', 'modern', 'narrow', 'patient', 'simple', 'striped', 'summer', 'ancient', 'balanced',
];
export const seconds = [
  'acorn', 'badger', 'basket', 'beacon', 'button', 'cactus', 'candle', 'cello', 'cherry', 'comet', 'dolphin', 'dragon', 'falcon', 'feather', 'ginger', 'guitar',
  'harbor', 'island', 'jaguar', 'kitten', 'lantern', 'lemon', 'lobster', 'meadow', 'mirror', 'monkey', 'needle', 'ocean', 'orchid', 'otter', 'panda', 'pigeon',
  'pocket', 'pumpkin', 'rabbit', 'ribbon', 'river', 'spider', 'teapot', 'tulip', 'umbrella', 'walnut', 'whale', 'window', 'zebra', 'bakery', 'bicycle', 'domino',
  'engine', 'fountain', 'hedgehog', 'library', 'notebook', 'octopus', 'penguin', 'raccoon', 'sailor', 'volcano',
];

/** Two words to know a device by, of which none stands in `taken`. */
export function twoWords(taken: string[]): string {
  const used = new Set(taken.flatMap((words) => words.split(' ')));
  return [firsts, seconds].map((list) => {
    const left = list.filter((word) => !used.has(word));
    return left[randomInt(left.length)];
  }).join(' ');
}
