import type { Layout } from '../layouts/layout.ts';

type Fill = 'low' | 'ground' | 'raised' | 'lift' | 'line' | 'ink' | 'soft' | 'faint' | 'fire' | 'fire-text' | 'cord' | 'plus' | 'plus-row' | 'minus' | 'minus-row';
/** x, y, width, height, colour, corner. */
type Box = [number, number, number, number, Fill, number?];

const word = (x: number, y: number, width: number, fill: Fill = 'soft'): Box => [x, y, width, 3, fill, 1.5];
const hair = (x: number, y: number, width: number, height = 0.75): Box => [x, y, width, height, 'line'];
/** Lines of a difference from `y` down: gone, come, the same. */
const difference = (x: number, width: number, y: number, kinds: string): Box[] =>
  [...kinds].flatMap((kind, at): Box[] => {
    const [row, text]: [Fill | null, Fill] = kind === '-' ? ['minus-row', 'minus'] : kind === '+' ? ['plus-row', 'plus'] : [null, 'faint'];
    const top = y + at * 7;
    return [...(row ? [[x, top, width, 7, row] as Box] : []), word(x + 7, top + 2, width * (0.32 + ((at * 37) % 40) / 100), text)];
  });
const chats = (x: number, withLogo: boolean): Box[] =>
  [34, 42, 38, 30, 46, 36].flatMap((width, at): Box[] => {
    const top = 30 + at * 23;
    return [
      ...(withLogo ? [[x - 7, top, 3.6, 3.6, 'cord', 1.8] as Box] : []), word(x, top, width), word(x, top + 6, width * 0.6, 'faint'),
      [withLogo ? x : 0, top + 14, withLogo ? 52 : 72, 1, 'cord'], [(withLogo ? x : 0) + 12 + ((at * 17) % 34), top + 14, 6, 1, 'fire'],
    ];
  });

const drawings: Record<Layout, Box[]> = {
  track: [
    [0, 0, 360, 225, 'low'], word(18, 9, 24, 'ink'), [4, 24, 64, 20, 'raised', 2], ...chats(14, true),
    [6, 16.25, 354, 1.5, 'line'], [6, 16.25, 77, 1.5, 'soft'], [82, 16.25, 1.5, 178, 'soft'], [6, 14.5, 5, 5, 'fire', 2.5],
    [76, 60, 170, 160, 'ground', 4], [250, 60, 106, 160, 'ground', 4], [82, 60, 1.5, 143, 'soft'], [82, 201.5, 10, 1.5, 'soft'],
    word(92, 8, 36, 'ink'), [92, 14.5, 5, 5, 'cord', 2.5], word(100, 23, 18, 'faint'), word(100, 31, 44), word(100, 41, 36),
    [156, 14.5, 5, 5, 'fire-text', 2.5], word(164, 23, 18, 'fire-text'), word(164, 31, 62, 'ink'), [164, 40, 18, 8, 'fire', 2], [185, 40, 22, 8, 'lift', 2],
    [240, 14.5, 5, 5, 'soft', 2.5], word(248, 23, 22, 'faint'), word(248, 31, 48), word(248, 41, 40), [318, 14.5, 5, 5, 'faint', 2.5], word(326, 23, 14, 'faint'),
    [92, 70, 146, 18, 'raised', 4], word(98, 77, 104, 'ink'), [80, 76, 5, 5, 'soft', 2.5], word(92, 98, 40, 'faint'), [81, 95, 3.5, 9, 'soft', 1.75],
    word(92, 112, 132, 'faint'), word(92, 119, 104, 'faint'), word(92, 131, 116, 'faint'), word(92, 138, 72, 'faint'),
    [92, 186, 146, 28, 'raised', 4], [92, 186, 112, 1, 'cord'], [192, 186, 12, 1, 'fire'], word(99, 195, 40, 'faint'),
    word(258, 68, 24, 'ink'), word(288, 68, 14, 'faint'), ...difference(251, 104, 82, ' --++++   -++ '),
  ],
  inline: [
    [0, 0, 360, 225, 'ground'], [0, 0, 72, 225, 'low'], word(8, 9, 24, 'ink'), [4, 24, 64, 20, 'raised', 2], ...chats(14, true),
    hair(72, 0, 0.75, 225), hair(252, 0, 0.75, 225), hair(72, 17, 288), word(84, 8, 36, 'ink'),
    word(84, 25, 120, 'ink'), word(84, 37, 140, 'faint'), word(84, 44, 104, 'faint'), hair(84, 55, 156),
    word(84, 61, 16, 'fire-text'), word(108, 61, 62), [108, 68, 18, 8, 'lift', 2], [129, 68, 22, 8, 'lift', 2],
    [79, 82, 166, 66, 'raised', 4], word(84, 89, 18, 'faint'), word(108, 89, 70, 'ink'), word(108, 99, 82), word(108, 107, 60), word(108, 115, 74), hair(84, 126, 156), word(84, 135, 54, 'faint'), [204, 132, 36, 9, 'fire', 2],
    word(84, 156, 16, 'faint'), word(108, 156, 72), word(84, 167, 16, 'faint'), word(108, 167, 64), [108, 174, 132, 1, 'cord'], [172, 174, 14, 1, 'fire'],
    [84, 190, 156, 26, 'raised', 4], [84, 190, 120, 1, 'cord'], [192, 190, 12, 1, 'fire'], word(91, 199, 40, 'faint'),
    word(260, 8, 24, 'ink'), word(290, 8, 14, 'faint'), word(260, 25, 50), ...difference(252.75, 107.25, 38, ' --++++   -++ '),
  ],
  beside: [
    [0, 0, 360, 225, 'low'], [73, 0, 162, 225, 'ground'], word(8, 9, 24, 'ink'), [0, 24, 72, 20, 'ground'], ...chats(8, false),
    word(82, 8, 34, 'ink'), [73, 17, 162, 22, 'raised'], word(82, 26, 112, 'ink'), word(82, 49, 128, 'faint'), word(82, 56, 98, 'faint'),
    [82, 67, 153, 14, 'low'], word(95, 72.5, 72, 'ink'), [86, 72, 4, 4, 'soft', 2], word(95, 88.5, 60), [86, 88, 4, 4, 'soft', 2], hair(82, 97, 144), word(82, 107, 122, 'faint'), word(82, 114, 98, 'faint'), word(82, 126, 68, 'faint'),
    [73, 190, 162, 1, 'cord'], [196, 190, 12, 1, 'fire'], word(82, 200, 40, 'faint'),
    word(243, 8, 16, 'ink'), word(267, 8, 18, 'faint'), word(291, 8, 14, 'faint'), word(243, 26, 76, 'ink'), word(251, 38, 70), word(251, 46, 56), word(251, 54, 64), word(243, 66, 24, 'faint'), word(251, 75, 50), word(251, 83, 44),
    ...difference(235, 125, 98, ' --++++   +'), hair(235, 190, 125), word(243, 197, 70, 'faint'), [243, 207, 36, 9, 'fire', 2], [283, 207, 28, 9, 'lift', 2],
  ],
};

/** A layout as it is, small: in the colours that are on right now. */
export function SmallLayout({ of }: { of: Layout }) {
  return (
    <svg className="small-layout" viewBox="0 0 360 225" aria-hidden="true">
      {drawings[of].map(([x, y, width, height, fill, corner = 0], at) => <rect key={at} x={x} y={y} width={width} height={height} rx={corner} data-fill={fill} />)}
    </svg>
  );
}
