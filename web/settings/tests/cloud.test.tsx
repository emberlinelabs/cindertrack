import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { CloudPart } from '../cloud.tsx';
import { agent } from './help.ts';

const page = world();

test('a task that did not begin keeps its words and says why, one that did says where to look', async () => {
  const answers = [{ text: 'no such environment', id: null }, { text: '', id: '0199-ab' }];
  page.core([], { '/api/agent-files/habits?agent=codex': { habits: null, cloud: true } });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (how?.method === 'POST' ? Response.json(answers.shift()) : others(where, how)));
  render(<CloudPart agent={agent('codex', 'Codex')} />);
  page.shows([]);
  await userEvent.type(await screen.findByRole('textbox', { name: 'Environment, by its id' }), 'env_1');
  const task = screen.getByRole<HTMLInputElement>('textbox', { name: 'What should be done' });
  await userEvent.type(task, 'mend it');
  await userEvent.click(screen.getByRole('button', { name: 'Begin the task' }));
  await screen.findByText('no such environment');
  expect(task.value).toBe('mend it');
  await userEvent.click(screen.getByRole('button', { name: 'Begin the task' }));
  expect((await screen.findByRole('status')).textContent).toContain('0199-ab');
  expect(task.value).toBe('');
  expect(screen.queryByText('no such environment')).toBeNull();
});
