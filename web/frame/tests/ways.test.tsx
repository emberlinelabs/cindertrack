import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { lastNote } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import type { GoalLine } from '../../../protocol/goals.ts';
import { showsChats } from '../../list/marked.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { nextWaiting } from '../goal-steps.ts';
import { handIsAt } from '../in-focus.ts';
import { go, usePlace } from '../place.ts';
import { useWays } from '../ways.ts';

beforeEach(() => openLive({ open: openFake, page: async () => ({ items: [], epoch: 0, more: false }) }));
afterEach(closeLive);

function Here({ hasBox }: { hasBox: boolean }) {
  useWays('c', null, null);
  return <><input aria-label="other" />{hasBox && <form className="composer"><textarea aria-label="box" /></form>}</>;
}

test('M leads into the message box and C to a new chat, and in a field they are letters', async () => {
  act(() => go({ view: 'chat', chatId: 'c' }));
  const { rerender } = render(<Here hasBox />);
  await userEvent.keyboard('m');
  expect(document.activeElement).toBe(screen.getByLabelText('box'));
  expect(screen.getByLabelText<HTMLTextAreaElement>('box').value, 'the key itself is not written').toBe('');
  await userEvent.keyboard('mc');
  expect(screen.getByLabelText<HTMLTextAreaElement>('box').value).toBe('mc');
  expect(location.pathname).toBe('/chat/c');

  screen.getByLabelText('box').blur();
  rerender(<Here hasBox={false} />);
  await userEvent.keyboard('m');
  await userEvent.keyboard('{Control>}c{/Control}');
  expect(location.pathname, 'copying is copying').toBe('/chat/c');
  await userEvent.keyboard('c');
  expect(location.pathname).toBe('/new');
});

test('M leads to the box the hand is at, and that of a subagent in the panel is never taken for the one of the talk', async () => {
  act(() => go({ view: 'chat', chatId: 'c' }));
  function Both({ hasBox = true }) {
    useWays('c', null, null);
    return <>{hasBox && <form className="composer"><textarea aria-label="box" /></form>}<aside className="panel"><form className="composer"><textarea aria-label="its box" /></form></aside></>;
  }
  const { rerender } = render(<Both />);
  const press = async () => {
    (document.activeElement as HTMLElement).blur();
    await userEvent.keyboard('m');
    return document.activeElement?.getAttribute('aria-label') ?? null;
  };
  expect(await press()).toBe('box');
  handIsAt(screen.getByLabelText('its box'));
  expect(await press()).toBe('its box');
  handIsAt(screen.getByLabelText('box'));
  expect(await press()).toBe('box');
  // The talk may have none, such as while it asks something.
  rerender(<Both hasBox={false} />);
  expect(await press()).toBeNull();
});

test('N leads to a subagent that waits for the person beside the chat it works for', async () => {
  FakeSocket.last.greets([chatLine('c'), chatLine('fox', { parentChatId: 'c', state: 'asking', since: 1, helper: { state: 'running', place: null, beganAt: 1, asks: 'person', endedAt: null, how: null, name: 'fox', goalId: null, role: null } })]);
  act(() => go({ view: 'chat', chatId: 'c' }));
  render(<Here hasBox={false} />);
  await userEvent.keyboard('n');
  expect(location.pathname + location.search).toBe('/chat/c/agent?path=fox');
});

test('one Escape never drops what was written in a form; what was sent, or is kept as a draft, holds nobody', async () => {
  const left = vi.fn();
  function Page() {
    useWays('c', null, left);
    return <>
      <form onSubmit={(event) => event.preventDefault()}><input aria-label="name" /><button type="button">Key</button><button>Save</button></form>
      <form className="composer"><textarea aria-label="box" /></form><button type="button">Beside</button>
    </>;
  }
  render(<Page />);
  await userEvent.type(screen.getByLabelText('box'), 'a draft');
  await userEvent.click(screen.getByText('Key'));
  await userEvent.keyboard('{Escape}');
  expect(left).toHaveBeenCalledTimes(1);

  await userEvent.type(screen.getByLabelText('name'), 'Dev');
  await userEvent.click(screen.getByText('Beside'));
  await userEvent.keyboard('{Escape}');
  expect(left).toHaveBeenCalledTimes(1);
  expect(lastNote()?.text).toContain('Esc');
  await userEvent.keyboard('{Escape}');
  expect(left, 'asked for twice').toHaveBeenCalledTimes(2);

  await userEvent.type(screen.getByLabelText('name'), 's');
  await userEvent.click(screen.getByText('Save'));
  await userEvent.keyboard('{Escape}');
  expect(left).toHaveBeenCalledTimes(3);
});

test('1 to 9 open the first chats of the list, and lead nowhere in a field or where there is none', async () => {
  showsChats(['a', 'b']);
  render(<Here hasBox={false} />);
  await userEvent.keyboard('2');
  expect(location.pathname).toBe('/chat/b');
  await userEvent.keyboard('3');
  await userEvent.type(screen.getByLabelText('other'), '1');
  expect(location.pathname).toBe('/chat/b');
});

test('up and down the list, back to the chat before, and to a panel of the open one', async () => {
  showsChats(['a', 'b', 'd']);
  function Page() {
    const place = usePlace();
    useWays('chatId' in place ? place.chatId : null, null, null);
    return null;
  }
  act(() => go({ view: 'chat', chatId: 'a' }));
  render(<Page />);
  act(() => FakeSocket.last.opens());
  FakeSocket.last.greets([chatLine('a'), chatLine('b'), chatLine('d')]);
  const press = async (keys: string) => { await userEvent.keyboard(keys); return location.pathname; };
  expect(await press('{Shift>}j{/Shift}')).toBe('/chat/b');
  expect(await press('{Shift>}j{/Shift}')).toBe('/chat/d');
  expect(await press('{Shift>}j{/Shift}'), 'it is the last one').toBe('/chat/d');
  expect(await press('b')).toBe('/chat/b');
  expect(await press('b'), 'to and fro').toBe('/chat/d');
  expect(await press('{Shift>}k{/Shift}')).toBe('/chat/b');
  expect(await press('f')).toBe('/chat/b/files');
});

test('who is done with a chat goes on to who waits longest, else to what nobody has seen', () => {
  const asks = (id: string, since: number) => chatLine(id, { state: 'asking', since });
  const goal = (id: string, leadChatId: string, changedAt: number) => ({ id, leadChatId, changedAt, state: 'needs-you' }) as GoalLine;
  expect(nextWaiting([asks('a', 1), asks('b', 5), asks('c', 3)], [], 'a')).toEqual({ chatId: 'c' });
  expect(nextWaiting([asks('a', 1), asks('b', 5)], [goal('g', 'a', 1), goal('h', 'x', 2)], 'a')).toEqual({ goalId: 'h' });
  expect(nextWaiting([chatLine('a'), chatLine('b', { unread: true, changedAt: 9 }), chatLine('c', { unread: true, changedAt: 4 }), chatLine('d', { unread: true, changedAt: 1, archivedAt: 2 })], [], 'a')).toEqual({ chatId: 'c' });
  expect(nextWaiting([asks('a', 1)], [], 'a')).toBeNull();
});

test('W shows the flow of the chat and S its stats, one in the place of the other; in a field they are letters', async () => {
  act(() => go({ view: 'chat', chatId: 'c' }));
  render(<Here hasBox={false} />);
  await userEvent.keyboard('w');
  expect(location.pathname).toBe('/chat/c/flow');
  const steps = history.length;
  await userEvent.keyboard('s');
  expect([location.pathname, history.length]).toEqual(['/chat/c/stats', steps]);
  await userEvent.type(screen.getByLabelText('other'), 'w');
  expect(location.pathname).toBe('/chat/c/stats');
});
