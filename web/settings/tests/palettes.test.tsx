import { act as inReact, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { PaletteSchema } from '../../../protocol/services.ts';
import { wear, type Palette } from '../../frame/look.ts';
import { Palettes } from '../palettes.tsx';

const worn = () => document.documentElement.dataset.palette ?? 'cinder';
const one = (name: string) => screen.getByRole('radio', { name }) as HTMLInputElement;
const above = vi.fn();
function open(onKeep: (palette: Palette) => Promise<void> = async () => {}) {
  const keep = vi.fn(async (palette: Palette) => {
    await onKeep(palette);
    wear({ palette });
    shown.rerender(<Palettes kept={palette} onKeep={keep} />);
  });
  const shown = render(<Palettes kept="cinder" onKeep={keep} />);
  return { keep, shown };
}
beforeEach(() => {
  wear({ palette: 'cinder' });
  above.mockReset();
  document.addEventListener('keydown', above, { once: true });
});

test('each drawn in its own colours; the whole app wears the one that is pointed at, and nothing is kept', async () => {
  const { keep } = open();
  expect(screen.getAllByRole('radio')).toHaveLength(PaletteSchema.options.length);
  expect([...document.querySelectorAll('svg')].every((svg) => svg.dataset.palette)).toBe(true);
  await userEvent.hover(screen.getByText('Jade'));
  expect(worn()).toBe('jade');
  fireEvent.pointerLeave(screen.getByRole('radiogroup'));
  expect([worn(), keep.mock.calls.length, one('CinderTrack').checked]).toEqual(['cinder', 0, true]);
});

test('a press keeps it', async () => {
  const { keep } = open();
  await userEvent.click(one('Cobalt'));
  expect(keep.mock.calls).toEqual([['cobalt']]);
  await waitFor(() => expect([worn(), one('Cobalt').checked]).toEqual(['cobalt', true]));
});

/** What the arrows do in a browser: the press, and then the next one is checked. */
const arrowTo = (name: string) => inReact(() => { fireEvent.keyDown(document.activeElement!, { key: 'ArrowRight' }); one(name).focus(); fireEvent.click(one(name)); });

test('the arrows try one after the other; Esc gives back the first and goes no further', async () => {
  const { keep } = open();
  one('CinderTrack').focus();
  arrowTo('Graphite');
  arrowTo('Cobalt');
  expect([worn(), one('Cobalt').checked, keep.mock.calls.length]).toEqual(['cobalt', true, 0]);
  above.mockReset();
  document.addEventListener('keydown', above);
  fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
  document.removeEventListener('keydown', above);
  expect([worn(), one('CinderTrack').checked, keep.mock.calls.length, above.mock.calls.length]).toEqual(['cinder', true, 0, 0]);
});

test('Enter keeps what the arrows found, and so does leaving; a page that is gone wears the old one', async () => {
  const { keep, shown } = open();
  one('CinderTrack').focus();
  arrowTo('Graphite');
  await userEvent.keyboard('{Enter}');
  expect(keep.mock.calls).toEqual([['graphite']]);
  arrowTo('Cobalt');
  fireEvent.blur(document.activeElement!, { relatedTarget: document.body });
  await waitFor(() => expect(keep.mock.calls).toEqual([['graphite'], ['cobalt']]));
  arrowTo('Clay');
  shown.unmount();
  expect(worn()).toBe('cobalt');
});
