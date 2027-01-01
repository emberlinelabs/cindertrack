import { expect, test } from 'vitest';

import type { Agent } from '../../../protocol/services.ts';
import { effortBeside } from '../effort-keys.ts';
import { effortFor, stopsOf } from '../models.ts';

const model = (id: string, more: object = {}) => ({ id, label: id, efforts: ['low', 'medium', 'high'], defaultEffort: 'medium', ...more });
const agentWith = (...models: object[]) => ({ id: 'claude', models }) as unknown as Agent;

test('without a chosen model the effort has the steps of the one the agent takes by itself', () => {
  const agent = agentWith(model('small', { efforts: ['low'] }), model('big', { isStandard: true }));
  expect(stopsOf(agent, null)).toEqual(['low', 'medium', 'high']);
  expect(effortBeside(agent, { model: null, effort: null }, 1)).toBe('high');
});

test('a chat that goes back to no chosen model keeps an effort that one has, and climbs by its steps', () => {
  const agent = agentWith(model('big', { isStandard: true }));
  expect(effortFor({ effort: 'high' }, agent, null)).toEqual({});
  expect(effortFor({ effort: 'max' }, agent, null)).toEqual({ effort: null });
  expect(effortFor({ effort: 'medium', climbs: ['low', 'medium', 'high'] }, agent, null)).toEqual({ effort: 'medium', climbs: ['low', 'medium', 'high'] });
});

test('where nobody knows that one, a stop of its own stands before the steps all of them have', () => {
  expect(stopsOf(agentWith(model('small', { efforts: ['low', 'medium'] }), model('big')), null)).toEqual([null, 'low', 'medium']);
  expect(stopsOf(agentWith(model('big', { isStandard: true, defaultEffort: null })), null)).toEqual([null, 'low', 'medium', 'high']);
});
