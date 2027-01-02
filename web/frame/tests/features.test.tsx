import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, test } from 'vitest';
import { ShapeSchema } from '../../../protocol/services.ts';
import { featuresOf, hasFeature, useFeature, type Feature } from '../features.ts';
import { tryOn, wear } from '../look.ts';

afterEach(() => { tryOn(); wear({ shape: 'cinder' }); });
const every = [...new Set(Object.values(featuresOf).flat())] as Feature[];

test('what was drawn after affectUI is in Linen alone: every other style has nothing it did not have', () => {
  expect(Object.keys(featuresOf)).toEqual(['affect']);
  for (const shape of ShapeSchema.options) {
    wear({ shape });
    expect(every.filter(hasFeature), shape).toEqual(shape === 'affect' ? every : []);
  }
});

test('another style, worn or only tried on, shows or hides it at once', () => {
  const Has = () => <p>{useFeature('context') ? 'there' : 'not there'}</p>;
  render(<Has />);
  expect(screen.getByText('not there')).toBeTruthy();
  act(() => tryOn({ shape: 'affect' }));
  expect(screen.getByText('there')).toBeTruthy();
  act(() => tryOn());
  expect(screen.getByText('not there')).toBeTruthy();
});
