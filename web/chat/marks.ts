export interface Point { x: number; y: number }
export interface Box extends Point { width: number; height: number }
export type Tool = 'arrow' | 'box' | 'pen' | 'text' | 'crop';
/** One mark on a picture, in the picture's own pixels, so that a crop before or after it changes nothing. */
export interface Step {
  tool: Tool;
  /** Every point of the pen, the place of a text, else where it was begun and let go. */
  at: Point[];
  /** How many of its pixels one pixel of the screen was: a mark stays as thick as it was drawn. */
  size: number;
  text?: string;
}

export interface Marks {
  /** The picture before it was marked. */
  from: string;
  steps: Step[];
  /** Those that are in the picture as it goes along now. */
  inIt: Step[];
}
/** The marks of a picture can be gone on with, or taken back, until the page is left. */
const known = new Map<string, Marks>();
export const marksOf = (path: string): Marks => known.get(path) ?? { from: path, steps: [], inIt: [] };
export const keepMarks = (path: string, marks: Marks): void => void known.set(path, marks);

export const boxOf = ([one, other]: Point[]): Box => ({ x: Math.min(one!.x, other!.x), y: Math.min(one!.y, other!.y), width: Math.abs(one!.x - other!.x), height: Math.abs(one!.y - other!.y) });
/** What is left of the picture after the last crop. */
export function viewOf(steps: Step[], whole: Box): Box {
  const last = steps.findLast(({ tool }) => tool === 'crop');
  if (!last) return whole;
  const { x, y, width, height } = boxOf(last.at);
  return { x: Math.round(x), y: Math.round(y), width: Math.max(1, Math.round(width)), height: Math.max(1, Math.round(height)) };
}

/** A press that slipped is no mark; a dot of the pen is one. */
export function isMark({ tool, at, size, text }: Step): boolean {
  if (tool === 'text') return Boolean(text?.trim());
  if (tool === 'pen') return true;
  const { width, height } = boxOf([at[0]!, at.at(-1)!]);
  return tool === 'crop' ? Math.min(width, height) >= 12 * size : Math.hypot(width, height) >= 6 * size;
}

const line = 3;
const head = 13;
/** As large as `--size-figure`, in which they are written. */
const letters = 20;

function trace(pen: CanvasRenderingContext2D, { tool, at, size }: Step): void {
  const [from, to] = [at[0]!, at.at(-1)!];
  pen.beginPath();
  if (tool === 'box') {
    const { x, y, width, height } = boxOf([from, to]);
    pen.rect(x, y, width, height);
    return;
  }
  pen.moveTo(from.x, from.y);
  // To the same point, too: with round ends that is a dot.
  for (const { x, y } of tool === 'pen' ? at : [to]) pen.lineTo(x, y);
  if (tool !== 'arrow') return;
  const angle = Math.atan2(to.y - from.y, to.x - from.x);
  for (const side of [-1, 1]) {
    pen.moveTo(to.x, to.y);
    pen.lineTo(to.x - head * size * Math.cos(angle + side * 0.5), to.y - head * size * Math.sin(angle + side * 0.5));
  }
}

export interface Ink { colour: string; around: string; face: string }
/** Draws the picture and its marks. Each has a dark edge: so it is seen on any picture. */
export function paint(pen: CanvasRenderingContext2D, picture: CanvasImageSource, whole: Box, view: Box, scale: number, steps: Step[], { colour, around, face }: Ink): void {
  pen.setTransform(scale, 0, 0, scale, -view.x * scale, -view.y * scale);
  pen.drawImage(picture, 0, 0, whole.width, whole.height);
  pen.lineCap = pen.lineJoin = 'round';
  for (const step of steps) {
    if (step.tool === 'crop') continue;
    pen.fillStyle = colour;
    if (step.tool === 'text') {
      pen.font = `600 ${letters * step.size}px ${face}`;
      pen.textBaseline = 'middle';
      pen.strokeStyle = around;
      pen.lineWidth = line * step.size;
      pen.strokeText(step.text!, step.at[0]!.x, step.at[0]!.y);
      pen.fillText(step.text!, step.at[0]!.x, step.at[0]!.y);
      continue;
    }
    trace(pen, step);
    for (const [ink, width] of [[around, line + 2], [colour, line]] as const) {
      pen.strokeStyle = ink;
      pen.lineWidth = width * step.size;
      pen.stroke();
    }
  }
}
/** What a crop would leave, while it is being drawn. */
export function paintCrop(pen: CanvasRenderingContext2D, view: Box, step: Step, { colour, around }: Ink): void {
  const { x, y, width, height } = boxOf([step.at[0]!, step.at.at(-1)!]);
  pen.beginPath();
  pen.rect(view.x, view.y, view.width, view.height);
  pen.rect(x, y, width, height);
  pen.globalAlpha = 0.6;
  pen.fillStyle = around;
  pen.fill('evenodd');
  pen.globalAlpha = 1;
  pen.strokeStyle = colour;
  pen.lineWidth = step.size;
  pen.strokeRect(x, y, width, height);
}
