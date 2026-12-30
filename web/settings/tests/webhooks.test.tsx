import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { world } from '../../goals/tests/world.tsx';
import { EnvironmentPart } from '../environment.tsx';
import { Webhooks } from '../webhooks.tsx';

const page = world();

test('an address is added with its events, its key is shown once, and a call that failed is made again', async () => {
  const sent: [string, any][] = [];
  const hook = { id: 'h', address: 'https://bot.example/x', events: ['needs-you', 'ready'], words: false, on: true };
  const call = { id: 's', hook: 'h', event: 'ready', at: 1, tries: 6, state: 'failed', code: null, why: 'There was no answer in time.', next: null };
  page.core([]);
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    const path = where.replace(/^https?:\/\/[^/]+/, '').replace('/api/webhooks', '');
    if (how?.method === undefined || how.method === 'GET') return Response.json({ hooks: sent.length > 0 ? [hook] : [], sent: sent.length > 0 ? [call] : [] });
    sent.push([`${how.method} ${path}`, how.body ? JSON.parse(String(how.body)) : null]);
    return Response.json(path === '' && how.method === 'POST' ? { hook, key: 'the-key' } : {});
  });
  render(<Webhooks />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add…' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), 'https://bot.example/x');
  await userEvent.click(screen.getByRole('switch', { name: 'failed' }));
  // Enter keeps no more than the button would: an address without any event is never called.
  const events = screen.getAllByRole<HTMLInputElement>('switch').filter((one) => one.checked);
  for (const one of events) await userEvent.click(one);
  await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), '{Enter}');
  expect(sent).toEqual([]);
  for (const one of events) await userEvent.click(one);
  await userEvent.click(screen.getByRole('button', { name: 'Save' }));
  await screen.findByText('the-key');
  expect(sent).toEqual([['POST ', { id: null, address: 'https://bot.example/x', events: ['needs-you', 'ready'], words: false, on: true }]]);
  // It is shown once, so nothing else that is done here takes it away.
  await userEvent.click(await screen.findByRole('button', { name: 'More for https://bot.example/x' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Change' }));
  expect(screen.getByText('the-key')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  await userEvent.click(screen.getByRole('button', { name: 'I have kept it' }));
  expect(screen.queryByText('the-key')).toBeNull();
  expect(screen.getByText(/There was no answer in time/)).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: 'Call again' }));
  await userEvent.click(screen.getByRole('switch', { name: /bot\.example/ }));
  await waitFor(() => expect(sent.slice(1)).toEqual([['POST /sent/s/again', null], ['POST ', { ...hook, on: false }]]));
});

test('what a form was refused ends with the form: neither the list nor the next form says it again', async () => {
  const hook = { id: 'h', address: 'https://bot.example/x', events: ['ready'], words: false, on: true };
  page.core([]);
  vi.stubGlobal('fetch', async (_: string, how?: RequestInit) => ((how?.method ?? 'GET') === 'GET' ? Response.json({ hooks: [hook], sent: [] }) : Response.json({ error: { code: 'bad-address', text: 'This is no address' } }, { status: 400 })));
  render(<Webhooks />);
  await userEvent.click(await screen.findByRole('button', { name: 'Add…' }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Address' }), 'x{Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('This is no address');
  await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
  expect(screen.queryByRole('alert')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Add…' }));
  expect(screen.queryByRole('alert')).toBeNull();
  // What a row is refused is said in the list, also while a form is open.
  await userEvent.click(screen.getByRole('switch', { name: /bot\.example/ }));
  expect((await screen.findByRole('alert')).closest('form')).toBeNull();
});

test('what cannot be brought back goes only after a yes: the key of an address, the value of a name', async () => {
  const sent: unknown[] = [];
  const hook = { id: 'h', address: 'https://bot.example/x', events: ['ready'], words: false, on: true };
  const names = [{ name: 'API_KEY', shown: '…', pays: false }, { name: 'OLD', shown: '', pays: false, lost: true }];
  page.core([]);
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => {
    if ((how?.method ?? 'GET') !== 'GET') sent.push(how!.method === 'DELETE' ? where.replace(/.*\/api/, '') : JSON.parse(String(how!.body)).remove);
    return Response.json(where.includes('/webhooks') ? { hooks: [hook], sent: [] } : { names, args: null, files: [], living: 0 });
  });
  render(<><Webhooks /><EnvironmentPart of={{ project: 'p' }} /></>);
  const choose = async (of: RegExp, what: string) => {
    await userEvent.click(await screen.findByRole('button', { name: of }));
    await userEvent.click(await screen.findByRole('menuitem', { name: what }));
  };
  await choose(/bot\.example/, 'Remove');
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove https://bot.example/x?' })).getByRole('button', { name: 'Cancel' }));
  await choose(/API_KEY/, 'Remove');
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove API_KEY?' })).getByRole('button', { name: 'Cancel' }));
  expect(sent).toEqual([]);
  await choose(/bot\.example/, 'Remove');
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove https://bot.example/x?' })).getByRole('button', { name: 'Remove' }));
  await choose(/API_KEY/, 'Remove');
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Remove API_KEY?' })).getByRole('button', { name: 'Remove' }));
  // Of this one nothing is left to lose.
  await choose(/OLD/, 'Remove');
  await waitFor(() => expect(sent).toEqual(['/webhooks/h', ['API_KEY'], ['OLD']]));
});
