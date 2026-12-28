import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, test, vi } from 'vitest';
import { Address, addressOfFile } from '../address.tsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

test('an address that could not be opened stays in the field, to be mended and tried again', async () => {
  vi.stubGlobal('fetch', async () => Response.json([]));
  const onGo = vi.fn();
  const address = (wanted: string | null) => <Address of={{ projectId: 'p', chatId: 'c' }} address="about:blank" wanted={wanted} recent={[]} off={false} field={null} onGo={onGo} />;
  const { rerender } = render(address(null));
  const field = screen.getByRole<HTMLInputElement>('combobox');
  await userEvent.type(field, 'localhots:5173{Enter}');
  expect(onGo).toHaveBeenLastCalledWith('localhots:5173');
  rerender(address('localhots:5173'));
  expect(field.value).toBe('localhots:5173');
  await userEvent.click(field);
  await userEvent.keyboard('{Enter}');
  expect(onGo).toHaveBeenCalledTimes(2);
  rerender(address(null));
  expect(field.value).toBe('');
});

test('a file has one address, however its path was written', () => {
  expect(addressOfFile('out/a b#1.html', '/shop')).toBe('file:///shop/out/a%20b%231.html');
  expect(addressOfFile('./../x/ü.html', '/shop')).toBe('file:///x/%C3%BC.html');
  expect(addressOfFile('/tmp/a.html', '/shop')).toBe('file:///tmp/a.html');
});
