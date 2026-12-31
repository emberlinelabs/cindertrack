import type { Point } from './hand.ts';
import { clamp, mix } from './stage.ts';

// Animals, each of one line that begins and ends at its tail. They look to the right, the ground is 0, y goes up.
// `s` is where in its gait one is, in whole turns.
interface Pose { line: Point[]; /** Such as an ear. */ more?: Point[][]; eyes: Point[]; /** So high it is in the air. */ up?: number }
interface Leg { stride: number; lift: number; toe: number; knee: number }

const turn = Math.PI * 2;
const wave = (x: number) => Math.sin(x * turn);
/** A foot in its walk: back along the ground, forward through the air. */
function foot(step: number, stride: number, lift: number): [number, number] {
  const p = step - Math.floor(step);
  return p < 0.55 ? [mix(stride, -stride, p / 0.55), 0] : [mix(-stride, stride, (1 - Math.cos(Math.PI * (p - 0.55) / 0.45)) / 2), lift * Math.sin(Math.PI * (p - 0.55) / 0.45)];
}
/** A leg like a stick, down and up again on the same line. `knee` bends forward, or back in a bird. */
function stick(hip: [number, number], step: number, { stride, lift, toe, knee }: Leg): Point[] {
  const [fx, fy] = foot(step, stride, lift);
  const [x, y] = [hip[0] + fx, fy + 3];
  const mid: Point = [(hip[0] + x) / 2 + knee * (0.5 + fy / (lift || 1) * 0.7), (hip[1] + y) / 2 + fy * 0.25];
  return [[...hip, true], mid, [x, y, true], [x + toe, y - 1, true], [x, y, true], mid, [...hip, true]];
}
/** A leg with two sides, wide as a post. */
function post(x: number, top: number, wide: number, step: number, stride: number, lift: number): Point[] {
  const [fx, fy] = foot(step, stride, lift);
  const half = wide / 2, y = fy + 4;
  return [[x + half, top, true], [x + half + fx, y, true], [x - half + fx, y, true], [x - half, top, true]];
}

const drawn = {
  bird: (s: number): Pose => {
    const nod = 7 * wave(s * 2), legs = { stride: 44, lift: 34, toe: 24, knee: -16 };
    return {
      line: [[-88, 116], [-40, 146], [18, 142], [48, 138], [66 + nod * 0.5, 172], [50 + nod, 212], [66 + nod, 246], [96 + nod, 246], [112 + nod, 226, true], [158 + nod, 206, true], [108 + nod, 210], [88 + nod, 206], [84 + nod * 0.7, 184], [94, 146], [74, 100], [30, 82],
        ...stick([18, 82], s, legs), ...stick([-8, 84], s + 0.5, legs), [-44, 94], [-86, 114]],
      eyes: [[84 + nod, 230], [103 + nod, 231]],
    };
  },
  elephant: (s: number): Pose => {
    const swing = 9 * wave(s + 0.2), [stride, lift] = [13, 15];
    return {
      line: [[-118, 100], [-100, 138], [-40, 166], [26, 158], [56, 154], [84, 178], [120, 166], [138, 124], [142 + swing * 0.5, 74], [152 + swing, 36], [176 + swing, 42, true], [168 + swing, 16], [136 + swing, 14], [118 + swing * 0.5, 56], [104, 86, true], [92, 76],
        ...post(76, 56, 32, s, stride, lift), [56, 63], ...post(36, 56, 30, s + 0.5, stride, lift), [-8, 64], ...post(-42, 54, 30, s + 0.55, stride, lift), [-63, 61], ...post(-86, 52, 32, s + 0.05, stride, lift), [-116, 76], [-118, 100]],
      more: [[[70, 158], [40, 146], [30, 112], [50, 88], [76, 104], [84, 140]]],
      eyes: [[102, 146], [122, 143]],
    };
  },
  rabbit: (s: number): Pose => {
    const p = s - Math.floor(s), up = Math.sin(Math.PI * clamp(p / 0.62)), lag = 16 * Math.sin(turn * p);
    const kick = p < 0.62 ? Math.sin(turn * p / 0.62) : 0;
    return {
      line: [[-78, 44], [-74, 88], [-28, 116], [24, 108], [30, 136], [10 - lag, 186], [20 - lag, 214], [38 - lag * 0.8, 200], [48, 146, true], [48 - lag * 0.6, 196], [64 - lag * 0.8, 212], [74 - lag * 0.4, 186], [68, 144], [96, 132], [112, 108], [96, 88], [70, 82], [66, 56],
        [82 + 22 * kick, 10 + 8 * up, true], [58 + 22 * kick, 4 + 6 * up, true], [42, 40], [16, 32], [36 - 60 * Math.max(0, kick), 8, true], [-30 - 56 * Math.max(0, kick), 2 - 8 * up, true], [-66, 12], [-78, 44]],
      eyes: [[78, 116], [95, 115]], up: 62 * up,
    };
  },
  mouse: (s: number): Pose => {
    const legs = { stride: 15, lift: 11, toe: 11, knee: 4 };
    return {
      line: [[-62, 18], [-46, 60], [-4, 80], [44, 76], [70, 100], [48, 126], [20, 106], [40, 76], [84, 60], [112, 30, true], [84, 18], [56, 16],
        ...stick([48, 16], s, legs), ...stick([30, 15], s + 0.5, legs), [0, 14], ...stick([-22, 14], s + 0.35, legs), ...stick([-38, 15], s + 0.85, legs), [-62, 18]],
      eyes: [[68, 50], [84, 48]],
    };
  },
  cat: (s: number): Pose => {
    const [stride, lift] = [24, 22];
    return {
      line: [[-92, 88], [-62, 116], [-14, 126], [26, 112], [44, 128, true], [46, 172, true], [70, 152, true], [90, 152, true], [114, 171, true], [118, 128, true], [126, 106], [104, 84], [78, 80], [68, 62],
        ...post(58, 48, 18, s, stride, lift), [45, 55], ...post(30, 50, 18, s + 0.5, stride, lift), [-8, 64], ...post(-46, 50, 18, s + 0.6, stride, lift), [-59, 56], ...post(-74, 48, 18, s + 0.1, stride, lift), [-93, 66], [-92, 88]],
      eyes: [[78, 119], [101, 118]],
    };
  },
  dog: (s: number): Pose => {
    const flat = 8 * wave(s + 0.25), flap = 12 * wave(s + 0.1);
    const leg = (x: number, at: number) => post(x, 32, 17, s + at, 34, 20);
    return {
      line: [[-158, 88], [-134, 80], [-60, 82 + flat], [30, 78 + flat], [78, 84], [100, 116], [130, 124], [150, 106], [188, 96], [196, 80, true], [156, 72], [124, 70], [112, 50], [106, 36],
        ...leg(94, 0), [80, 38], ...leg(66, 0.14), [0, 38 + flat], [-70, 36 + flat], ...leg(-106, 0.5), [-119, 38], ...leg(-132, 0.64), [-148, 56], [-158, 88]],
      more: [[[104, 112], [84 - flap * 0.4, 92 + flap * 0.3], [80 - flap, 58 + flap], [98 - flap, 50 + flap], [112 - flap * 0.4, 76 + flap * 0.4], [116, 106]]],
      eyes: [[130, 104], [146, 102]],
    };
  },
  /** For every agent that has no animal of its own. */
  snail: (s: number): Pose => {
    const long = 9 * wave(s), look = 5 * wave(s * 2);
    return {
      line: [[-128, 6], [-76, 14], [-86, 58], [-54, 116], [8, 134], [62, 104], [72, 48], [36, 16], [-14, 26], [-26, 66], [6, 92], [36, 72], [24, 48], [6, 60], [24, 48], [52, 26], [84, 26], [104 + long, 74], [112 + long + look, 116, true], [118 + long, 80], [130 + long, 82], [140 + long + look, 114, true], [140 + long, 70], [136 + long, 30], [112 + long, 5], [40, 3], [-60, 2], [-128, 6]],
      eyes: [[112 + long + look, 124], [140 + long + look, 122]],
    };
  },
};

export interface Beast {
  pose(step: number): Pose;
  /** How far it reaches: left, right, down and up. */
  box: [number, number, number, number];
  /** Where it holds what it leads. */
  mouth: [number, number];
  /** It walks on the ceiling. */
  isOver?: true;
  /** Its line and what fills it, by day and by night. */
  day: [string, string];
  night: [string, string];
}
const beasts: Record<string, Beast> = {
  claude: { pose: drawn.bird, box: [-100, 182, -10, 264], mouth: [158, 206], day: ['#f15a22', '#ffd3c0'], night: ['#ff7d4d', '#6a2f18'] },
  codex: { pose: drawn.elephant, box: [-132, 198, -10, 194], mouth: [172, 40], day: ['#2546c7', '#ccd6f8'], night: ['#8aa2ff', '#2a3878'] },
  opencode: { pose: drawn.rabbit, box: [-96, 126, -16, 252], mouth: [112, 108], day: ['#0fa3a3', '#bfe9e4'], night: ['#3fcfca', '#135355'] },
  pi: { pose: drawn.mouse, box: [-76, 128, -10, 142], mouth: [112, 30], day: ['#eaa50e', '#fce6ac'], night: ['#f6bd3f', '#5f4911'] },
  antigravity: { pose: drawn.cat, box: [-106, 140, -10, 186], mouth: [126, 106], isOver: true, day: ['#8a4fd6', '#e2d4f8'], night: ['#b795f7', '#473173'] },
  dsh: { pose: drawn.dog, box: [-174, 210, -10, 140], mouth: [196, 80], day: ['#e0468f', '#fbd0e2'], night: ['#f77fb8', '#6a2749'] },
};
const others: Pick<Beast, 'day' | 'night'>[] = [
  { day: ['#3b7d3f', '#cfe8c9'], night: ['#86cf84', '#274a29'] }, { day: ['#1f7fb8', '#c6e3f5'], night: ['#6fc0f0', '#1d4660'] },
  { day: ['#a8552b', '#f3d6c2'], night: ['#dd9468', '#5a3018'] }, { day: ['#6b6f1c', '#e6e8b4'], night: ['#c5ca62', '#454818'] },
];
/** Of an agent without its own it is a snail, in the same ink each time. */
export function beastOf(agent: string): Beast {
  if (Object.hasOwn(beasts, agent)) return beasts[agent]!;
  const at = [...agent].reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % others.length;
  return { pose: drawn.snail, box: [-140, 166, -10, 146], mouth: [142, 36], ...others[at]! };
}
