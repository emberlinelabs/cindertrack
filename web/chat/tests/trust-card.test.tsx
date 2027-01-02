import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Trust } from '../../../protocol/trust.ts';
import { forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { TrustCard } from '../trust-card.tsx';

const it = (id: string, more: Partial<Trust['brought'][number]>): Trust['brought'][number] => ({ id, kind: 'server', agent: null, name: 'db', runs: 'npx db', file: '.mcp.json', ...more });
let trust: Trust;
let sent: { ids: string[]; yes: boolean }[];
let refusal: string | null;
beforeEach(() => {
  openLive({ open: openFake });
  [sent, refusal] = [[], null];
  trust = { state: 'open', brought: [it('a', { agent: 'Claude Code' }), it('b', { agent: 'GitHub Copilot' }), it('c', { kind: 'hook', agent: 'Claude Code', name: 'SessionStart', runs: 'sh a.sh', file: '.claude/settings.json' }), it('d', { kind: 'command', name: 'Test', runs: 'npm test' })] };
  vi.stubGlobal('fetch', async (where: string, given?: RequestInit) => {
    if (!String(where).includes('/trust')) return Response.json({ agents: [], first: null });
    if (given?.method !== 'POST') return Response.json(trust);
    if (refusal) return Response.json({ error: { code: 'changed', text: refusal } }, { status: 409 });
    const body = JSON.parse(String(given.body));
    sent.push(body);
    trust = { ...trust, state: body.yes ? 'yes' : 'files' };
    return Response.json(trust);
  });
});
afterEach(() => {
  cleanup();
  closeLive();
  forgetAnswers();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});
const card = () => screen.findByRole('region', { name: 'Do you trust what this folder brings along?' });

test('it says in short what was found, one thing once, and shows the words of each', async () => {
  render(<TrustCard of={{ projectId: 'p1' }} />);
  expect((await card()).textContent).toContain('1 MCP server, 1 hook of Claude Code, and 1 quick command');
  expect(screen.queryByText('sh a.sh')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Look at each' }));
  expect(screen.getByText('sh a.sh')).toBeTruthy();
  expect(screen.getAllByText('npx db')).toHaveLength(1);
});

test('a command for new folders is not called a quick one: it starts by itself', async () => {
  trust.brought = [it('d', { kind: 'command', name: 'setup', runs: 'npm ci', file: '.cindertrack/commands.json', step: 'setup' })];
  render(<TrustCard of={{ projectId: 'p1' }} />);
  expect((await card()).textContent).toContain('1 command for new folders');
  fireEvent.click(screen.getByRole('button', { name: 'Look at each' }));
  expect(screen.getByText('Command in each new worktree').closest('li')!.textContent).toContain('npm ci');
});

test('the answer is for all that was shown, and then it is gone', async () => {
  render(<TrustCard of={{ projectId: 'p2' }} />);
  await card();
  fireEvent.click(screen.getByRole('button', { name: 'Files only, start nothing' }));
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(sent).toEqual([{ ids: ['a', 'b', 'c', 'd'], yes: false }]);
});

test('a yes to what stands folded only unfolds it, twice in a row too; the next one counts', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  render(<TrustCard of={{ projectId: 'p6' }} />);
  await card();
  const yes = screen.getByRole('button', { name: 'Look, then trust…' });
  fireEvent.click(yes);
  expect(screen.getByText('sh a.sh')).toBeTruthy();
  expect(yes.textContent).toBe('I trust it, use all of it');
  fireEvent.click(yes);
  expect(sent).toEqual([]);
  vi.advanceTimersByTime(1000);
  fireEvent.click(yes);
  await waitFor(() => expect(screen.queryByRole('region')).toBeNull());
  expect(sent).toEqual([{ ids: ['a', 'b', 'c', 'd'], yes: true }]);
});

test('a yes names what stands out of sight, and then one press is the answer', async () => {
  vi.useFakeTimers({ toFake: ['performance'] });
  const tall = vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) { return this.matches('.brought') ? 400 : 0; });
  render(<TrustCard of={{ projectId: 'p7' }} />);
  await card();
  const yes = screen.getByRole('button', { name: 'Look, then trust…' });
  fireEvent.pointerDown(yes);
  fireEvent.click(yes);
  expect(yes.textContent).toBe('Trust without seeing the rest');
  expect(screen.getByRole('status').textContent).toContain('20 more lines');
  vi.advanceTimersByTime(1000);
  fireEvent.click(yes);
  await waitFor(() => expect(sent).toEqual([{ ids: ['a', 'b', 'c', 'd'], yes: true }]));
  tall.mockRestore();
});

test('hooks of Git with the same words are one entry with all their names, and each still counts', async () => {
  const hook = (name: string, runs: string) => it(name, { kind: 'git', name, runs, file: `.git/hooks/${name}` });
  trust.brought = [it('path', { kind: 'git', name: 'core.hookspath', runs: '.husky/_', file: '.git/config' }), hook('pre-commit', 'sh h'), hook('pre-push', 'sh h'), hook('commit-msg', 'sh other')];
  render(<TrustCard of={{ projectId: 'p8' }} />);
  expect((await card()).textContent).toContain('4 commands of Git');
  fireEvent.click(screen.getByRole('button', { name: 'Look at each' }));
  expect(screen.getAllByRole('listitem').map((one) => one.textContent)).toEqual(['core.hookspath .git/config.husky/_', 'pre-commit and pre-push .git/hookssh h', 'commit-msg .git/hookssh other']);
});

test('no stray key answers, and a refusal is said in place', async () => {
  render(<TrustCard of={{ projectId: 'p3' }} />);
  const region = await card();
  expect(region.contains(document.activeElement)).toBe(false);
  expect(region.querySelector('[data-kind="main"]')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Look at each' }));
  refusal = 'The folder brings something else along now. Look at it again.';
  fireEvent.click(screen.getByRole('button', { name: 'I trust it, use all of it' }));
  expect((await screen.findByRole('alert')).textContent).toContain('something else along now');
  expect(sent).toEqual([]);
});

test('nothing to ask, nothing to see; what was answered comes back only when the person wants to look', async () => {
  trust = { state: 'none', brought: [] };
  const { container } = render(<TrustCard of={{ projectId: 'p4' }} />);
  await waitFor(() => expect(container.innerHTML).toBe(''));
  trust = { state: 'files', brought: [it('a', {})] };
  render(<TrustCard of={{ projectId: 'p5' }} isReviewing />);
  await card();
});
