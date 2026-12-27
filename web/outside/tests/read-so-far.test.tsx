import { cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, test } from 'vitest';
import type { ReadSoFar as SoFar } from '../../../protocol/outside.ts';
import { setLanguage } from '../../words/words.ts';
import { ReadSoFar } from '../read-so-far.tsx';

beforeEach(() => setLanguage('en'));
afterEach(cleanup);

test('it says how much is read, then what is left out, then nothing', () => {
  const said = (reading: Partial<SoFar> | undefined, of?: 'numbers') => [...render(<ReadSoFar reading={reading && { read: 0, all: 0, left: 0, agents: [], waits: false, ...reading }} of={of} />).container.querySelectorAll('p')].map((line) => line.textContent);
  expect(said({ read: 812, all: 1167 })).toEqual([expect.stringMatching(/812 of 1,167 .* The others are read bit by bit\.$/)]);
  expect(said({ read: 1167, all: 1167 })).toEqual([]);
  expect(said(undefined)).toEqual([]);
  // Only those that will be added are promised, and of the others it is said how many and why.
  expect(said({ read: 955, all: 1145, left: 180, agents: [{ label: 'Antigravity', count: 64 }, { label: 'Cursor', count: 3 }], waits: true }, 'numbers')).toEqual([
    'So far 955 of 965 older chats are counted here. The others are added bit by bit. It goes on once the computer has less to do.',
    '180 older chats are not counted here until you open them',
    'What stands in these only their agent could tell, and it is not started for that: Antigravity\u00a0(64) and Cursor\u00a0(3)',
    'The files of 113 of them are gone, too large or cannot be read',
  ]);
  expect(said({ read: 1164, all: 1167, left: 3 })).toEqual(['3 older chats are found by their name only, until you open them', 'The files of 3 of them are gone, too large or cannot be read']);
});
