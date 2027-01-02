import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState, type ReactNode } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { initialsOf } from '../avatar.tsx';
import { Breadcrumb, crumbsOf } from '../breadcrumb.tsx';
import { hexIn, hexOf, hueOf } from '../colour-sums.ts';
import { useContextMenu } from '../context-menu.tsx';
import { addMonths, Calendar, weeksOf } from '../date-picker.tsx';
import { EmailDraft } from '../email-draft.tsx';
import { FilterMenu } from '../filter-menu.tsx';
import { HoverCard } from '../hover-card.tsx';
import { NotificationStack } from '../notification-stack.tsx';
import { placesOf } from '../pagination.tsx';
import { PickOne } from '../select.tsx';
import { timesOf } from '../time-picker.tsx';
import { Button } from '../button.tsx';
import { Logo } from '../logo.tsx';

beforeEach(() => setLanguage('en'));
afterEach(() => { vi.useRealTimers(); });

test('a month begins on the day the week begins with, and a shorter one ends on its last day', () => {
  expect(weeksOf('2027-01-15', 1)[0]).toEqual(['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03']);
  expect(weeksOf('2027-01-15', 7)[0]![0]).toBe('2026-12-27');
  expect(weeksOf('2027-02-10', 1)).toHaveLength(4);
  expect(addMonths('2027-01-31', 1)).toBe('2027-02-28');
  expect(addMonths('2027-01-15', -1)).toBe('2026-12-15');
});

test('the keys go through a calendar and stop at its limits', () => {
  const picked = vi.fn();
  render(<Calendar value="2027-01-30" max="2027-02-10" onPick={picked} />);
  const press = (key: string) => fireEvent.keyDown(document.activeElement!, { key });
  screen.getByRole('button', { name: 'Saturday, January 30, 2027' }).focus();
  press('ArrowRight');
  press('ArrowRight');
  expect(document.activeElement!.getAttribute('aria-label')).toBe('Monday, February 1, 2027');
  press('PageDown');
  expect(document.activeElement!.getAttribute('aria-label')).toBe('Wednesday, February 10, 2027');
  expect(screen.getByRole('button', { name: 'Next month' }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(document.activeElement!);
  expect(picked).toHaveBeenCalledWith('2027-02-10');
});

test('the times of a day keep to their limits and hold the one that stands', () => {
  expect(timesOf(30, '09:10', '09:00', '10:00')).toEqual(['09:00', '09:10', '09:30', '10:00']);
  expect(timesOf(30)).toHaveLength(48);
});

test('each step of a path leads to its folder, here, at home and on a drive', () => {
  const went = vi.fn();
  const labels = (path: string, home?: string) => crumbsOf(path, went, home).map(({ label }) => label);
  const press = (path: string, at: number, home?: string) => { crumbsOf(path, went, home)[at]!.onPress!(); return went.mock.lastCall![0]; };
  expect(labels('web/parts')).toEqual(['web', 'parts']);
  expect(press('web/parts', 1)).toBe('web/parts');
  expect(labels('/home/ada/work/api', '/home/ada')).toEqual(['~', 'work', 'api']);
  expect(press('/home/ada/work/api', 1, '/home/ada')).toBe('/home/ada/work');
  expect(labels('/srv/data')).toEqual(['/', 'srv', 'data']);
  expect(press('/srv/data', 0)).toBe('/');
  expect(press('/srv/data', 1)).toBe('/srv');
  expect(press('C:\\work\\api', 0)).toBe('C:\\');
  expect(press('C:\\work\\api', 1)).toBe('C:\\work');
});

test('a long path keeps its ends, and the middle stands behind a button', async () => {
  const went = vi.fn();
  render(<Breadcrumb steps={crumbsOf('a/b/c/d/e/f', went)} />);
  expect(screen.getAllByRole('listitem').map((one) => one.textContent)).toEqual(['a', '…', 'e', 'f']);
  await userEvent.click(screen.getByRole('button', { name: 'Show the folders between' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'c' }));
  expect(went).toHaveBeenCalledWith('a/b/c');
});

test('the letters of a name are whole letters', () => {
  expect(['Ngan Nguyen', 'Đỗ Văn An', 'jo', 'Robert King III', '👩‍💻 Lab', ''].map(initialsOf)).toEqual(['NN', 'ĐA', 'J', 'RK', '👩‍💻L', '?']);
});

test('the numbers of pages keep their count of places', () => {
  expect(placesOf(2, 3)).toEqual([1, 2, 3]);
  for (const page of [1, 4, 5, 9, 17, 20]) expect(placesOf(page, 20)).toHaveLength(7);
  expect(placesOf(9, 20)).toEqual([1, null, 8, 9, 10, null, 20]);
});

test('a colour goes to hue and back, and a word is none', () => {
  for (const hex of ['#e07a3f', '#000000', '#ffffff', '#0190fe', '#12ab34']) expect(hexOf(hueOf(hex))).toBe(hex);
  expect(hexIn('ABC')).toBe('#aabbcc');
  expect(hexIn('red')).toBeNull();
});

test('the mark of what is chosen stands in the button and in the list', async () => {
  const options = [{ value: 'claude', label: 'Opus 5.6', icon: <Logo of="claude" /> }, { value: 'codex', label: 'GPT-6', icon: <Logo of="codex" /> }];
  const { container } = render(<PickOne name="Model" value="claude" options={options} onChange={() => {}} />);
  expect(container.querySelector('.button .logo')).toBeTruthy();
  await userEvent.click(screen.getByRole('button', { name: /Opus 5\.6/ }));
  expect(screen.getAllByRole('menuitemradio').map((one) => one.querySelector('.logo') !== null)).toEqual([true, true]);
});

function Listed({ itemsAt, children }: { itemsAt: Parameters<typeof useContextMenu>[1]; children: ReactNode }) {
  const { onContextMenu, menu } = useContextMenu('Files', itemsAt);
  return <div onContextMenu={onContextMenu}>{children}{menu}</div>;
}
test('the other button opens the menu of what lies under the pointer, and nothing where there is none', async () => {
  const renamed = vi.fn();
  render(
    <Listed itemsAt={(target) => (target.id === 'a' ? [{ label: 'Rename', onPress: renamed }] : null)}><p id="a">a.ts</p><p id="b">empty</p></Listed>,
  );
  expect(fireEvent.contextMenu(screen.getByText('empty'))).toBe(true);
  expect(screen.queryByRole('menu')).toBeNull();
  expect(fireEvent.contextMenu(screen.getByText('a.ts'))).toBe(false);
  await userEvent.click(screen.getByRole('menuitem', { name: 'Rename' }));
  expect(renamed).toHaveBeenCalledTimes(1);
});
test('a finger gets the menu once it is let go, and a press that is broken off gets none later', () => {
  vi.useFakeTimers();
  render(<Listed itemsAt={() => [{ label: 'Rename', onPress: () => {} }]}><p>a.ts</p></Listed>);
  const press = () => fireEvent(screen.getByText('a.ts'), Object.assign(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }), { pointerType: 'touch' }));
  const ends = (type: string) => act(() => { dispatchEvent(new Event(type)); vi.runAllTimers(); });
  press();
  expect(screen.queryByRole('menu')).toBeNull();
  ends('pointercancel');
  ends('pointerup');
  expect(screen.queryByRole('menu')).toBeNull();
  press();
  ends('pointerup');
  expect(screen.getByRole('menu')).toBeTruthy();
});

test('a card opens for a hand that rests, waits for one on its way into it, and Escape closes it', () => {
  vi.useFakeTimers();
  render(<HoverCard card={() => <p>Opus 5.6, effort low</p>}><span>Reviewer</span></HoverCard>);
  const name = screen.getByText('Reviewer').parentElement!;
  const wait = (time: number) => act(() => { vi.advanceTimersByTime(time); });
  fireEvent.pointerEnter(name, { pointerType: 'touch' });
  wait(1000);
  expect(screen.queryByText('Opus 5.6, effort low')).toBeNull();
  fireEvent.pointerEnter(name, { pointerType: 'mouse' });
  wait(450);
  expect(screen.getByText('Opus 5.6, effort low')).toBeTruthy();
  fireEvent.pointerLeave(name);
  wait(100);
  fireEvent.pointerEnter(name, { pointerType: 'mouse' });
  wait(1000);
  expect(screen.getByText('Opus 5.6, effort low')).toBeTruthy();
  fireEvent.keyDown(document.body, { key: 'Escape' });
  expect(screen.queryByText('Opus 5.6, effort low')).toBeNull();
});

test('what narrows a list is taken off one by one or all at once', async () => {
  function Filters() {
    const [value, setValue] = useState<Record<string, string[]>>({ agent: ['claude'] });
    return <><FilterMenu button={<Button label="Filter" />} name="Filter" clear="Clear all" value={value} onChange={setValue} groups={[{ id: 'agent', label: 'Agent', options: [{ id: 'claude', label: 'Claude' }, { id: 'codex', label: 'Codex' }] }]} /><output>{JSON.stringify(value)}</output></>;
  }
  render(<Filters />);
  await userEvent.click(screen.getByRole('button', { name: 'Filter' }));
  await userEvent.click(screen.getByRole('checkbox', { name: 'Codex' }));
  expect(screen.getByRole('status').textContent).toBe('{"agent":["claude","codex"]}');
  await userEvent.click(screen.getByRole('button', { name: 'Remove Claude' }));
  expect(screen.getByRole('status').textContent).toBe('{"agent":["codex"]}');
  await userEvent.click(screen.getByRole('button', { name: 'Clear all' }));
  expect(screen.getByRole('status').textContent).toBe('{}');
});

test('put away, a notification makes room for the next', async () => {
  const closed = vi.fn();
  render(<NotificationStack notices={[{ id: 'a', name: 'First' }, { id: 'b', name: 'Second' }]} onClose={closed} />);
  expect(screen.getByText('First')).toBeTruthy();
  expect(screen.queryByText('Second')).toBeNull();
  await userEvent.click(screen.getByRole('button', { name: 'Close' }));
  expect(closed).toHaveBeenCalledWith('a');
});

test('a mail is sent as it was changed, and keeps what was written in each tone', async () => {
  const sent = vi.fn();
  const words = { to: 'To', message: 'Message', tone: 'Tone', discard: 'Discard', send: 'Send mail', undo: 'Undo', sent: (to: string) => `Sent to ${to}`, discarded: 'Discarded' };
  render(<EmailDraft about="Renewal" contacts={[{ name: 'Minh', address: 'minh@example.com' }]} tones={[{ id: 'a', label: 'Friendly', text: 'Hi' }, { id: 'b', label: 'Short', text: 'Yo' }]} words={words} onSend={sent} onUndo={() => {}} />);
  await userEvent.type(screen.getByLabelText('Message'), ' Minh');
  await userEvent.click(screen.getByRole('radio', { name: 'Short' }));
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Yo');
  await userEvent.click(screen.getByRole('radio', { name: 'Friendly' }));
  await userEvent.click(screen.getByRole('button', { name: 'Send mail' }));
  expect(sent).toHaveBeenCalledWith({ to: 'minh@example.com', text: 'Hi Minh' });
  expect(screen.getByText('Sent to minh@example.com')).toBeTruthy();
});
