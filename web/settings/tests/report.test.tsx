import { readFileSync } from 'node:fs';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { keep } from '../../frame/kept.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { heads, issueOf, reportLink } from '../report-link.ts';
import { ReportPage } from '../report.tsx';
import { coreOf } from './help.ts';

const asked = (address: string) => new URL(address).searchParams;
const log = (count: number) => Array.from({ length: count }, (_, at) => `Sentence ${at} broke off: Error: ENOENT`).join('\n');

test('the issue opens with the words of the person, the versions and the log, and is called after their first line', () => {
  const { address, isAll } = reportLink('Merging stands still.\nI pressed it twice.', `CinderTrack 1\nGit 2.50\n\n${log(3)}`);
  expect(isAll).toBe(true);
  expect(address).toMatch(/^https:\/\/github\.com\/emberlinelabs\/cindertrack\/issues\/new\?/);
  expect(asked(address).get('title')).toBe('Merging stands still.');
  expect(asked(address).get('body')).toBe(`${heads.what}\n\nMerging stands still.\nI pressed it twice.\n\n${heads.about}\n\n~~~text\nCinderTrack 1\nGit 2.50\n\n${log(3)}\n~~~`);
});

test('of a log that is too long for an address the newest lines go along, and the versions', () => {
  const { address, isAll } = reportLink('Kaputt', `CinderTrack 1\n\n${log(400)}`);
  expect(isAll).toBe(false);
  expect(address.length).toBeLessThanOrEqual(6000);
  const body = asked(address).get('body')!;
  expect(body).toContain('CinderTrack 1');
  expect(body).toContain('Sentence 399 ');
  expect(body).not.toContain('Sentence 0 ');
});

test('words that are too long by themselves are not cut: the page opens empty', () => {
  for (const about of ['CinderTrack 1', `CinderTrack 1\n\n${log(3)}`]) expect(reportLink('ữ'.repeat(2000), about)).toEqual({ address: 'https://github.com/emberlinelabs/cindertrack/issues/new', isAll: false });
});

test('whoever comes by GitHub itself finds the same two heads', () => {
  const template = readFileSync('.github/ISSUE_TEMPLATE/bug.md', 'utf8');
  for (const head of Object.values(heads)) expect(template.split('\n')).toContain(head);
});

const told = { about: 'CinderTrack 1\nGit 2.50', log: 'A shell broke off: Error: EPIPE' };
beforeEach(() => {
  openLive({ open: openFake });
  for (const [key, first] of [['report what', ''], ['report about', null]] as const) keep(key, first);
});
afterEach(() => {
  closeLive();
  vi.unstubAllGlobals();
});
const shown = (answers: Record<string, unknown> = { '/api/report': told }) => (coreOf(answers), render(<ReportPage />));
const what = () => screen.getByRole<HTMLTextAreaElement>('textbox', { name: /What happened/ });
const about = () => screen.findByRole<HTMLTextAreaElement>('textbox', { name: 'Versions and log' });

test('nothing goes out before the press; then what stands in the fields does', async () => {
  const opened = vi.fn();
  vi.stubGlobal('open', opened);
  shown();
  await waitFor(async () => expect((await about()).value).toMatch(/^CinderTrack 1\nGit 2\.50\nBrowser: .+\n\nA shell broke off: Error: EPIPE$/));
  await userEvent.type(what(), 'It stands still');
  fireEvent.change(await about(), { target: { value: 'CinderTrack 1' } });
  expect(opened).not.toHaveBeenCalled();
  await userEvent.click(screen.getByRole('button', { name: 'Open on GitHub' }));
  expect(asked(opened.mock.calls[0]![0]).get('body')).toBe(issueOf('It stands still', 'CinderTrack 1'));
});

test('what does not fit is said, and all of it can be copied', async () => {
  const user = userEvent.setup();
  shown();
  await waitFor(async () => expect((await about()).value).toContain('EPIPE'));
  expect(screen.queryByText(/too long/)).toBe(null);
  fireEvent.change(await about(), { target: { value: `CinderTrack 1\n\n${log(400)}` } });
  expect(within(screen.getByRole('status')).getByText(/too long/)).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Copy all' }));
  expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  expect(await navigator.clipboard.readText()).toBe(issueOf('', `CinderTrack 1\n\n${log(400)}`));
});

test('a draft is there again for whoever comes back', async () => {
  const { unmount } = shown();
  await userEvent.type(what(), 'It stands still');
  unmount();
  shown();
  expect(what().value).toBe('It stands still');
});

test('without an answer of the core the person can still write, and ask again', async () => {
  shown({});
  expect(await screen.findByRole('button', { name: 'Try again' })).toBeTruthy();
  expect((await about()).value).toBe('');
});
