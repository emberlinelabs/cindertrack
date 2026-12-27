import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { Shapes } from '../shapes.tsx';

test('eight, each shown on parts that wear it; a press keeps it', async () => {
  const choose = vi.fn(async () => {});
  render(<Shapes shape="cinder" palette="cinder" onChoose={choose} />);
  expect(screen.getAllByRole('radio')).toHaveLength(8);
  expect([...document.querySelectorAll<HTMLElement>('.shape-sample')].map((sample) => sample.dataset.shape)).toEqual(['cinder', 'affect', 'assistant', 'kokonut', 'shadcn', 'cult', 'pierre', 'aion']);
  expect((screen.getByRole('radio', { name: 'CinderTrack' }) as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByRole('button')).toBeNull();
  await userEvent.click(screen.getByRole('radio', { name: 'Linen' }));
  expect(choose.mock.calls).toEqual([[{ shape: 'affect' }]]);
});

test('a shape leaves the colours as they are and offers its own', async () => {
  const choose = vi.fn(async () => {});
  const shown = render(<Shapes shape="affect" palette="jade" onChoose={choose} />);
  await userEvent.click(screen.getByRole('button', { name: 'Use the colours of Linen too' }));
  expect(choose.mock.calls).toEqual([[{ palette: 'affect' }]]);
  shown.rerender(<Shapes shape="affect" palette="affect" onChoose={choose} />);
  expect(screen.queryByRole('button')).toBeNull();
});
