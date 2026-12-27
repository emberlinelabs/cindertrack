import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Attachment } from '../../../protocol/events.ts';
import { isMark, paint, viewOf, type Step } from '../marks.ts';
import { Markup } from '../markup.tsx';

const whole = { x: 0, y: 0, width: 1000, height: 500 };
const step = (tool: Step['tool'], ...at: [number, number][]): Step => ({ tool, at: at.map(([x, y]) => ({ x, y })), size: 2 });

test('a crop is what is left, whichever way it was drawn, and the last one counts', () => {
  expect(viewOf([], whole)).toEqual(whole);
  const crops = [step('crop', [900, 400], [100, 50]), step('arrow', [0, 0], [9, 9]), step('crop', [200, 100], [300.4, 220])];
  expect(viewOf(crops.slice(0, 2), whole)).toEqual({ x: 100, y: 50, width: 800, height: 350 });
  expect(viewOf(crops, whole)).toEqual({ x: 200, y: 100, width: 100, height: 120 });
});

test('a press that slipped is no mark, a dot of the pen is one', () => {
  expect(isMark(step('arrow', [10, 10], [15, 12]))).toBe(false);
  expect(isMark(step('box', [10, 10], [40, 10]))).toBe(true);
  expect(isMark(step('crop', [10, 10], [400, 20]))).toBe(false);
  expect(isMark(step('pen', [10, 10], [10, 10]))).toBe(true);
  expect(isMark({ ...step('text', [1, 1]), text: '  ' })).toBe(false);
});

const drawn: string[] = [];
const pen = new Proxy({} as Record<string, unknown>, {
  get: (_, name) => (...given: unknown[]) => void drawn.push([name, ...given.filter((one) => typeof one !== 'object')].join(' ')),
  set: () => true,
}) as unknown as CanvasRenderingContext2D;

test('marks keep their place on the picture when it is cropped', () => {
  drawn.length = 0;
  paint(pen, new Image(), whole, { x: 100, y: 50, width: 200, height: 100 }, 0.5, [step('box', [120, 60], [160, 90])], { colour: 'a', around: 'b', face: 'c' });
  expect(drawn).toContain('setTransform 0.5 0 0 0.5 -50 -25');
  expect(drawn).toContain('rect 120 60 40 30');
});

const file: Attachment = { name: 'home page.webp', mime: 'image/webp', path: '/data/files/chat/a.webp', bytes: 9 };
beforeEach(() => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(pen as never);
  vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, width: 500, height: 250 } as DOMRect);
  HTMLCanvasElement.prototype.setPointerCapture = () => {};
  HTMLCanvasElement.prototype.toBlob = function (done, type) {
    done(new Blob(['x'], { type }));
  };
  vi.stubGlobal('Image', class {
    onload?: () => void;
    naturalWidth = 1000;
    naturalHeight = 500;
    set src(_: string) {
      queueMicrotask(() => this.onload?.());
    }
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
const drag = (from: [number, number], to: [number, number]) => {
  const at = ([clientX, clientY]: [number, number]) => ({ clientX, clientY, isPrimary: true, pointerId: 1, button: 0 });
  const canvas = screen.getByRole('img', { hidden: true });
  fireEvent.pointerDown(canvas, at(from));
  fireEvent.pointerMove(canvas, at(to));
  fireEvent.pointerUp(canvas, at(to));
};
const press = (name: string) => userEvent.click(screen.getByRole('button', { name, hidden: true }));
const isOff = (name: string) => screen.getByRole('button', { name, hidden: true }).getAttribute('aria-disabled') === 'true';

test('a marked picture is handed over; when that fails the marks stay, and closing loses none', async () => {
  const onKeep = vi.fn<(marked: File, from: string, steps: Step[]) => Promise<void>>().mockRejectedValueOnce(new Error('away')).mockResolvedValue();
  const onClose = vi.fn();
  const { unmount } = render(<Markup file={file} chatId="chat" onKeep={onKeep} onClose={onClose} />);
  await waitFor(() => expect(isOff('Done')).toBe(false));
  drag([10, 10], [100, 50]);
  await press('Text');
  fireEvent.click(screen.getByRole('img', { hidden: true }), { clientX: 250, clientY: 125 });
  await userEvent.keyboard('off{Enter}');
  await press('Done');
  expect((await screen.findByRole('alert', { hidden: true })).textContent).toContain('your marks are still here');
  expect(onClose).not.toHaveBeenCalled();
  unmount();

  render(<Markup file={file} chatId="chat" onKeep={onKeep} onClose={onClose} />);
  await waitFor(() => expect(isOff('Done')).toBe(false));
  await press('Done');
  const [marked, from, steps] = onKeep.mock.lastCall!;
  expect([marked.name, marked.type, from]).toEqual(['home page.png', 'image/png', file.path]);
  expect(steps).toEqual([{ tool: 'arrow', at: [{ x: 20, y: 20 }, { x: 200, y: 100 }], size: 2 }, { tool: 'text', at: [{ x: 500, y: 250 }], size: 2, text: 'off' }]);
  await press('Take back the last mark');
  await press('Take back the last mark');
  expect(isOff('Take back the last mark')).toBe(true);
});
