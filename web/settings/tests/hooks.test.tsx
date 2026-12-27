import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test } from 'vitest';
import type { HookLine } from '../../../protocol/hooks.ts';
import { world } from '../../goals/tests/world.tsx';
import { Hooks } from '../desk/hooks.tsx';
import { agent, agentsOf } from './help.ts';

const page = world();
beforeEach(() => localStorage.clear());

const spot = { agent: 'claude', side: 'person' as const, place: 0, event: 'PreToolUse', group: 0, index: 0 };
const hook = (more: Partial<HookLine>): HookLine => ({ agent: 'claude', side: 'person', file: '/h/.claude/settings.json', event: 'PreToolUse', matcher: 'Bash', kind: 'command', line: 'guard', timeout: null, version: 'v', spot, id: null, more: [], ...more });
const place = (id: string, more = {}) => ({ agent: id, side: 'person', file: `/h/${id}.json`, events: [{ name: 'PreToolUse', matches: true }, { name: 'Stop', matches: false }, { name: 'NewerOne', matches: true }], allOff: null, asksWith: null, ...more });
const deskAgent = (id: string) => ({ id, label: id, side: 'person', instructions: false, helpers: false, skillSwitch: false, plugins: false, servers: [] });

test('hooks are switched, changed, tried and made where they stand', async () => {
  const sent: [string, any][] = [];
  const answers: Record<string, unknown> = {
    '/api/agents': agentsOf(agent('claude', 'Claude'), agent('codex', 'Codex')),
    '/api/agent-files/agents': ['claude', 'codex'].map(deskAgent),
    '/api/agent-files/hooks': { hooks: [hook({}), hook({ event: 'Stop', matcher: '', line: 'say done', spot: null, id: 'off1' }), hook({ agent: 'codex', event: 'NewerOne', matcher: '', kind: 'prompt', line: 'Is it so?', spot: { ...spot, agent: 'codex' } })], troubles: [], agents: [place('claude', { allOff: '/h/.claude/settings.json' }), place('codex', { asksWith: '/hooks' })] },
    '/api/agent-files/hooks/try': { verdict: 'blocks', code: 2, out: '', said: 'not that', took: 1234 },
  };
  page.core([], answers);
  const others = fetch;
  globalThis.fetch = async (where, how) => {
    if (how?.method === 'POST' && String(where).includes('/hooks')) {
      sent.push([String(where).split('/hooks')[1]!, JSON.parse(String(how.body))]);
      return Response.json(answers[String(where).replace(/^https?:\/\/[^/]+/, '')] ?? {});
    }
    return others(where, how);
  };
  render(<Hooks />);
  page.shows([]);

  const guard = await screen.findByRole('switch', { name: /Before a tool runs, Bash/ });
  expect(screen.getByText(/settings\.json says that no hook runs/)).toBeTruthy();
  expect(screen.getByText(/runs a new or changed hook only once you agreed to it with \/hooks/)).toBeTruthy();
  expect(screen.getByRole('switch', { name: /NewerOne/ })).toBeTruthy();
  await userEvent.click(guard);
  await userEvent.click(screen.getByRole('switch', { name: /When it is done answering/ }));
  await waitFor(() => expect(sent).toEqual([['/turn', { project: null, spot, id: null, version: 'v', on: false }], ['/turn', { project: null, spot: null, id: 'off1', version: 'v', on: true }]]));

  const menu = () => userEvent.click(screen.getByRole('button', { name: /Before a tool runs, Bash/ }));
  await menu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Change…' }));
  const command = screen.getByRole('textbox', { name: 'Command' });
  await userEvent.type(command, ' --all');
  await userEvent.type(screen.getByRole('textbox', { name: 'At most' }), 'x');
  expect(screen.getByText('A number of seconds, or nothing')).toBeTruthy();
  await userEvent.clear(screen.getByRole('textbox', { name: 'At most' }));
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(sent.at(-1)).toEqual(['', { project: null, agent: 'claude', side: 'person', spot, version: 'v', hook: { event: 'PreToolUse', matcher: 'Bash', command: 'guard --all', timeout: null } }]));

  await menu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Try it…' }));
  await userEvent.click(screen.getByRole('button', { name: 'Run it' }));
  await screen.findByText('It stops this');
  expect(screen.getByText('not that')).toBeTruthy();
  expect(JSON.parse(sent.at(-1)![1].input)).toMatchObject({ hook_event_name: 'PreToolUse', tool_name: 'Bash' });

  // Nothing of it is kept, so it is asked first.
  const before = sent.length;
  await menu();
  await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
  const dialog = within(await screen.findByRole('dialog'));
  expect(dialog.getByText('guard')).toBeTruthy();
  expect(sent).toHaveLength(before);
  await userEvent.click(dialog.getByRole('button', { name: 'Delete' }));
  await waitFor(() => expect(sent.at(-1)).toEqual(['', { project: null, agent: 'claude', side: 'person', spot, version: 'v', hook: null }]));

  await userEvent.click(screen.getByRole('button', { name: 'Add' }));
  const form = screen.getByRole('heading', { name: 'New hook' }).closest('section')!;
  expect((within(form).getByRole('button', { name: 'Create' }) as HTMLButtonElement).getAttribute('aria-disabled') ?? String((within(form).getByRole('button', { name: 'Create' }) as HTMLButtonElement).disabled)).toBe('true');
});
