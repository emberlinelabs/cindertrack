import { fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { go, takeLinks, usePlace } from '../../frame/place.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { homes, pages } from '../pages.tsx';
import { Settings } from '../settings.tsx';
import { agent, agentsOf, coreOf, keepsSettings } from './help.ts';

function Shown() {
  const place = usePlace();
  return <Settings page={place.view === 'settings' ? place.page : undefined} />;
}
const house = { version: '2', first: false, language: 'en', layout: 'inline', colours: 'computer', computer: { name: 'mac', system: 'mac', home: '/w' }, device: { id: 'd', name: 'D' } };
let endLinks = () => {};
beforeEach(() => {
  openLive({ open: openFake });
  endLinks = takeLinks();
});
afterEach(() => {
  endLinks();
  closeLive();
  vi.unstubAllGlobals();
});
async function open(page: string, guest: object | null = null): Promise<void> {
  coreOf({ '/api/agents': agentsOf(agent('claude', 'Claude')), '/api/house': { ...house, guest }, ...keepsSettings() });
  go({ view: 'settings', page });
  render(<Shown />);
  await screen.findByRole('link', { name: /Claude/ });
}
const list = () => [...document.querySelectorAll('.settings-pages a')].map((link) => link.querySelector('span')!.textContent).slice(2);
const tabs = (name: string) => within(screen.getByRole('navigation', { name })).getAllByRole('link');

test('the list has eleven pages at most, and each page of the settings is in one of them, once', () => {
  expect(homes.length).toBeLessThanOrEqual(11);
  expect(homes.flatMap((home) => home.pages).toSorted()).toEqual(pages.map(({ id }) => id).toSorted());
  // One that has several needs a name of its own.
  expect(homes.filter((home) => home.pages.length > 1 && !home.name)).toEqual([]);
});

test('an address of old opens its tab, under the name of the whole page', async () => {
  await open('hooks');
  expect(list()).toEqual(['How it works', 'Appearance', 'Chat', 'Projects', 'Permissions and tools', 'Keyboard shortcuts', 'Usage', 'The agents\' files', 'Devices and people', 'API and webhooks', 'Version and space']);
  expect(screen.getByRole('heading', { level: 1, name: 'The agents\' files' })).toBeTruthy();
  expect(tabs('The agents\' files').map((tab) => [tab.textContent, tab.getAttribute('aria-current')])).toEqual([
    ['Skills', null], ['MCP tools', null], ['Instructions', null], ['Subagents', null], ['Hooks', 'page'], ['Plugins', null], ['Older versions', null],
  ]);
  expect(document.querySelector('.settings-pages a[aria-current]')!.textContent).toBe('The agents\' files');
});

test('from tab to tab the focus stays on the row, and back leads out of the settings, not through the tabs', async () => {
  await open('api');
  const steps = history.length;
  await userEvent.click(screen.getByRole('link', { name: 'Webhooks' }));
  expect(location.pathname).toBe('/settings/webhooks');
  expect(document.activeElement).toBe(screen.getByRole('link', { name: 'Webhooks' }));
  expect(history.length).toBe(steps);
});

test('a page alone has no tabs, and a guest sees no tab that is the owner\'s', async () => {
  await open('projects', { of: 'Max', terminal: true });
  expect(document.querySelector('.page-tabs')).toBeNull();
  // Of version and space a guest has the space alone, so the line is called that.
  await vi.waitFor(() => expect(list().at(-1)).toBe('Space'));
  await userEvent.click(screen.getByRole('link', { name: 'Devices and people' }));
  expect(tabs('Devices and people').map((tab) => tab.textContent)).toEqual(['Phone and devices', 'Other computers']);
});

test('who looks for a page finds it by its own name, and all tabs by the name of the whole', async () => {
  await open('work');
  const look = (words: string) => fireEvent.change(screen.getByRole('searchbox'), { target: { value: words } });
  look('older versions');
  expect(screen.getByRole('link', { name: /Older versions/ }).getAttribute('href')).toBe('/settings/copies');
  look('devices and people');
  expect([...document.querySelectorAll('.settings-pages a')].map((link) => link.getAttribute('href'))).toEqual(['/settings/devices', '/settings/people', '/settings/machines']);
});

test('a page is found by the word on its tab too, which is said beside its name', async () => {
  await open('look');
  await userEvent.type(screen.getByRole('searchbox'), 'general');
  expect(screen.getByRole('link', { name: /^Chat.*General/ }).getAttribute('href')).toBe('/settings/chat');
});
