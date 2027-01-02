import { act, fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { setLanguage } from '../../words/words.ts';
import { Checkbox } from '../checkbox.tsx';
import { Choice } from '../choice.tsx';
import { Field } from '../field.tsx';
import { MomentField } from '../moment-field.tsx';
import { OtpInput } from '../otp-input.tsx';
import { stepped } from '../stepped.ts';
import { TagInput, tagsIn } from '../tag-input.tsx';
import { TextArea } from '../text-area.tsx';
import { ToggleGroup } from '../toggle-group.tsx';

beforeEach(() => setLanguage('en'));
afterEach(() => { vi.useRealTimers(); });

const field = (name: string) => screen.getByLabelText(name) as HTMLInputElement;

function Number({ first, onStepped = () => {} }: { first: string; onStepped?: () => void }) {
  const [value, setValue] = useState(first);
  return <Field label="Minutes" kind="number" step={5} least={1} most={60} value={value} onChange={setValue} onStepped={onStepped} />;
}

test('a number goes by its step and never beyond what there may be', () => {
  expect(stepped('10', 5)).toBe('15');
  expect(stepped('58', 5, 1, 60)).toBe('60');
  expect(stepped('3', -5, 1, 60)).toBe('1');
  expect(stepped('60', 5, 1, 60)).toBe('60');
  expect(stepped('1,000', 5)).toBe('1005');
  expect(stepped('0.125', 1)).toBe('1.125');
  // Where a part of one counts, three places behind the point are no thousands.
  expect(stepped('1.125', 1, 0.1, 100)).toBe('2.125');
  expect(stepped('1,5', 1, 0.1, 100)).toBe('2.5');
  expect(stepped('', 5, 1)).toBe('1');
  expect(stepped('0.1', 0.2)).toBe('0.3');
  expect(stepped('0,5', 1)).toBe('1.5');
  expect(stepped('20,000', 10_000)).toBe('30000');
  expect(stepped('lots', 5)).toBe('lots');
});

test('a number field goes by its buttons and by the arrows, and a button that leads nowhere says so', async () => {
  const over = vi.fn();
  render(<Number first="50" onStepped={over} />);
  await userEvent.click(screen.getByRole('button', { name: 'More' }));
  expect(field('Minutes').value).toBe('55');
  expect(over).toHaveBeenCalledTimes(1);
  fireEvent.keyDown(field('Minutes'), { key: 'ArrowDown' });
  expect(field('Minutes').value).toBe('50');
  fireEvent.keyDown(field('Minutes'), { key: 'PageUp' });
  expect(field('Minutes').value).toBe('60');
  expect(screen.getByRole('button', { name: 'More' }).getAttribute('aria-disabled')).toBe('true');
});

test('held down it goes on by itself, and the click at the end of that adds nothing', () => {
  vi.useFakeTimers();
  render(<Number first="10" />);
  const more = screen.getByRole('button', { name: 'More' });
  fireEvent.pointerDown(more, { button: 0 });
  act(() => { vi.advanceTimersByTime(400 + 2 * 70); });
  fireEvent.pointerUp(more);
  fireEvent.click(more);
  expect(field('Minutes').value).toBe('25');
  act(() => { vi.advanceTimersByTime(1000); });
  expect(field('Minutes').value).toBe('25');
});

test('held down and let go beside it, what it came to is kept all the same', () => {
  vi.useFakeTimers();
  const kept = vi.fn();
  render(<Number first="10" onStepped={kept} />);
  const more = screen.getByRole('button', { name: 'More' });
  fireEvent.pointerLeave(more);
  expect(kept).not.toHaveBeenCalled();
  fireEvent.pointerDown(more, { button: 0 });
  act(() => { vi.advanceTimersByTime(400); });
  fireEvent.pointerLeave(more);
  expect(field('Minutes').value).toBe('15');
  expect(kept).toHaveBeenCalledTimes(1);
});

test('a finger leaves only after it was let go, and the click behind that adds nothing', () => {
  vi.useFakeTimers();
  render(<Number first="10" />);
  const more = screen.getByRole('button', { name: 'More' });
  fireEvent.pointerDown(more, { button: 0, pointerType: 'touch' });
  act(() => { vi.advanceTimersByTime(400); });
  fireEvent.pointerUp(more, { pointerType: 'touch' });
  fireEvent.pointerLeave(more, { pointerType: 'touch' });
  fireEvent.click(more);
  expect(field('Minutes').value).toBe('15');
});

test('a secret is shown only when it is asked for', async () => {
  render(<Field label="Key" kind="password" value="abc" onChange={() => {}} />);
  expect(field('Key').type).toBe('password');
  await userEvent.click(screen.getByRole('button', { name: 'Show what is written' }));
  expect(field('Key').type).toBe('text');
});

function Tags({ first = [] as string[], onKeep = () => {} }: { first?: string[]; onKeep?: (tags: string[]) => unknown }) {
  const [tags, setTags] = useState(first);
  return <TagInput label="Files" value={tags} onChange={(next) => { setTags(next); return onKeep(next); }} />;
}
test('several values in one field: by Enter, by comma, pasted as a list, each once', async () => {
  expect(tagsIn(' a, b\n\nc ,a')).toEqual(['a', 'b', 'c']);
  const kept = vi.fn();
  render(<Tags first={['a']} onKeep={kept} />);
  await userEvent.type(field('Files'), 'b{Enter}c,');
  expect(kept).toHaveBeenLastCalledWith(['a', 'b', 'c']);
  await userEvent.click(field('Files'));
  await userEvent.paste('d\na\ne');
  expect(kept).toHaveBeenLastCalledWith(['a', 'b', 'c', 'd', 'e']);
  await userEvent.click(screen.getByRole('button', { name: 'Remove b' }));
  expect(kept).toHaveBeenLastCalledWith(['a', 'c', 'd', 'e']);
});
test('the last value comes back to be put right, and leaving the field keeps it', async () => {
  const kept = vi.fn();
  render(<Tags first={['a', 'web']} onKeep={kept} />);
  await userEvent.type(field('Files'), '{Backspace}');
  expect(field('Files').value).toBe('web');
  await userEvent.type(field('Files'), '/**');
  await userEvent.tab();
  expect(kept).toHaveBeenLastCalledWith(['a', 'web/**']);
});
test('what could not be kept stands in the field again, and a list goes in where the cursor is', async () => {
  let answer: unknown = false;
  const kept = vi.fn(async () => answer);
  render(<TagInput label="Files" value={['a']} onChange={kept} />);
  await userEvent.type(field('Files'), 'web/{Enter}');
  expect(kept).toHaveBeenLastCalledWith(['a', 'web/']);
  expect(field('Files').value).toBe('web/');
  expect(screen.queryByRole('button', { name: 'Remove web/' })).toBeNull();
  kept.mockRejectedValueOnce(new Error('away'));
  await userEvent.type(field('Files'), '{Enter}');
  expect(field('Files').value).toBe('web/');
  answer = true;
  await userEvent.click(field('Files'));
  await userEvent.paste('b.ts\nc.ts');
  expect(kept).toHaveBeenLastCalledWith(['a', 'web/b.ts', 'c.ts']);
});

test('a code has a cell for each letter over one real field, which takes a whole link', async () => {
  const typed = vi.fn();
  const { container } = render(<OtpInput aria-label="Code" value="AB" length={8} group={4} onChange={typed} />);
  expect([...container.querySelectorAll('i')].map((cell) => cell.textContent).join('|')).toBe('A|B||||||');
  await userEvent.click(field('Code'));
  await userEvent.paste('https://a.example/#in=ABCD1234');
  expect(typed).toHaveBeenLastCalledWith(expect.stringContaining('#in=ABCD1234'));
});
test('a whole code that is pasted takes the place of the wrong one, a part of one goes in where it is put', async () => {
  const typed = vi.fn();
  render(<OtpInput aria-label="Code" value="AAAABBBB" length={8} group={4} onChange={typed} />);
  await userEvent.click(field('Code'));
  await userEvent.paste('K7Q4 M2XP');
  expect(typed).toHaveBeenLastCalledWith('K7Q4 M2XP');
  field('Code').setSelectionRange(0, 4);
  await userEvent.paste('CCCC');
  expect(typed).toHaveBeenLastCalledWith('CCCCBBBB');
});

test('a box can say that only some of it is chosen', () => {
  const { rerender } = render(<Checkbox label="All" note="Of this folder" some checked={false} onChange={() => {}} />);
  const box = screen.getByRole('checkbox', { name: 'All', description: 'Of this folder' }) as HTMLInputElement;
  expect(box.indeterminate).toBe(true);
  rerender(<Checkbox label="All" checked onChange={() => {}} />);
  expect(box.indeterminate).toBe(false);
});

test('of several that may hold, each is turned by itself, and they keep their order', async () => {
  const chosen = vi.fn();
  render(<ToggleGroup name="State" value={['c']} options={['a', 'b', 'c'].map((value) => ({ value, label: value }))} onChange={chosen} />);
  await userEvent.click(screen.getByRole('checkbox', { name: 'a' }));
  expect(chosen).toHaveBeenLastCalledWith(['a', 'c']);
  await userEvent.click(screen.getByRole('checkbox', { name: 'c' }));
  expect(chosen).toHaveBeenLastCalledWith([]);
});

test('pressed on one choice and let go over another, the other is meant', () => {
  const chosen = vi.fn();
  render(<Choice name="Days" value="a" options={[{ value: 'a', label: 'Day' }, { value: 'b', label: 'Week' }]} onChange={chosen} />);
  const [day, week] = ['Day', 'Week'].map((name) => screen.getByRole('radio', { name }).closest('label')!) as [HTMLLabelElement, HTMLLabelElement];
  document.elementFromPoint = () => week;
  fireEvent.pointerDown(day);
  fireEvent.pointerUp(day);
  expect(chosen).toHaveBeenCalledWith('b');
  chosen.mockClear();
  fireEvent.pointerDown(day);
  fireEvent.pointerCancel(day);
  fireEvent.pointerUp(day);
  expect(chosen).not.toHaveBeenCalled();
  Reflect.deleteProperty(document, 'elementFromPoint');
});

test('words count only once their end is near', () => {
  const { rerender } = render(<TextArea label="Wish" value="short" maxLength={100} onChange={() => {}} />);
  expect(screen.queryByText('5 / 100')).toBeNull();
  rerender(<TextArea label="Wish" value={'a'.repeat(90)} maxLength={100} onChange={() => {}} />);
  expect(screen.getByText('90 / 100')).toBeTruthy();
});

test('what is chosen in the calendar stands in the field as if it was typed, in a form too', async () => {
  const [changed, picked, form] = [vi.fn(), vi.fn(), vi.fn()];
  render(<form onChange={form}><MomentField type="date" aria-label="Day" defaultValue="2027-01-04" min="2027-01-03" onChange={({ target }) => changed(target.value)} onPicked={picked} /></form>);
  await userEvent.click(screen.getByRole('button', { name: 'Choose in a calendar' }));
  expect((screen.getByRole('button', { name: 'Saturday, January 2, 2027' }) as HTMLButtonElement).disabled).toBe(true);
  await userEvent.click(screen.getByRole('button', { name: 'Wednesday, January 20, 2027' }));
  expect(field('Day').value).toBe('2027-01-20');
  expect(changed).toHaveBeenLastCalledWith('2027-01-20');
  expect(picked).toHaveBeenLastCalledWith('2027-01-20');
  expect(form).toHaveBeenCalled();
});
test('a moment begins within its limits, whichever half of it is chosen first', async () => {
  const at = () => field('When').value;
  const when = () => <MomentField type="datetime-local" aria-label="When" min="2099-01-20T14:10" />;
  const { unmount } = render(when());
  await userEvent.click(screen.getByRole('button', { name: 'Choose in a calendar' }));
  await userEvent.click(screen.getByRole('button', { name: /January 20, 2099/ }));
  expect(at()).toBe('2099-01-20T14:30');
  await userEvent.click(screen.getByRole('button', { name: /January 21, 2099/ }));
  expect(at()).toBe('2099-01-21T14:30');
  unmount();
  render(when());
  await userEvent.click(screen.getByRole('button', { name: 'Choose in a calendar' }));
  await userEvent.click(screen.getAllByRole('menuitemradio')[0]!);
  expect(at()).toBe('2099-01-20T14:30');
});
