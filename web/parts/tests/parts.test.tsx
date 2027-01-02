import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Copy } from 'lucide-react';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { useKey } from '../../frame/keys.ts';
import { OnScreen } from '../../live/on-screen.ts';
import { agent, agentsOf, coreOf } from '../../settings/tests/help.ts';
import { dropAll, lastNote } from '../../list/way-back.ts';
import { setLanguage } from '../../words/words.ts';
import { AskMore } from '../ask-more.tsx';
import { Button } from '../button.tsx';
import { Choice } from '../choice.tsx';
import { piecesOf } from '../code-pieces.ts';
import { Dialog } from '../dialog.tsx';
import { Field } from '../field.tsx';
import { Fold } from '../fold.tsx';
import { Fuse } from '../fuse.tsx';
import { useInText, useReckonedAnew } from '../in-text.ts';
import { Logo } from '../logo.tsx';
import { Menu, type MenuItem } from '../menu.tsx';
import { Row } from '../row.tsx';
import { Switch } from '../switch.tsx';
import { showByKey, Tip } from '../tip.tsx';

const button = (name: string) => screen.getByRole('button', { name });

beforeEach(() => setLanguage('en'));
afterEach(() => {
  vi.useRealTimers();
  dropAll();
});

test('a press that was refused says so, and the button can be pressed again', async () => {
  render(<Button label="Stop" onPress={async () => { throw new Error('It cannot be stopped.'); }} />);
  await userEvent.click(button('Stop'));
  expect(lastNote()?.text).toBe('Not done: It cannot be stopped.');
  expect(button('Stop').getAttribute('aria-disabled')).toBe(null);
});

test('so does an item of a menu', async () => {
  render(<Menu button={<Button label="Level" opens />} items={[{ label: 'Lean', onPress: async () => { throw new Error('The file is locked.'); } }]} />);
  await userEvent.click(button('Level'));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Lean' }));
  expect(lastNote()?.text).toBe('Not done: The file is locked.');
});

test('a second press does nothing until the first has settled', async () => {
  const waits: (() => void)[] = [];
  const press = vi.fn(() => new Promise<void>((done) => waits.push(done)));
  render(<Button label="Commit" onPress={press} />);
  await userEvent.dblClick(button('Commit'));
  expect(press).toHaveBeenCalledTimes(1);
  expect(button('Commit').getAttribute('aria-disabled')).toBe('true');
  await act(async () => waits[0]!());
  await userEvent.click(button('Commit'));
  expect(press).toHaveBeenCalledTimes(2);
  await act(async () => waits[1]!());
});

test('a button says its name, its key, what is happening, and does nothing when it is off', async () => {
  const press = vi.fn();
  render(<><Button icon={Copy} hint="Copy the answer" onPress={press} /><Button label="Merge" hint="esc" off onPress={press} /><Button label="Push" hint="To the server too" busy="Pushing" onPress={press} /></>);
  await userEvent.click(button('Copy the answer'));
  await userEvent.click(button('Merge'));
  await userEvent.click(button('Pushing'));
  expect(press).toHaveBeenCalledTimes(1);
  expect(within(button('Merge')).getByText('esc').getAttribute('aria-hidden')).toBe('true');
  expect(button('Pushing').getAttribute('aria-description')).toBe('To the server too');
});

const pressed = vi.fn();
const items = (...names: string[]): (MenuItem | 'line')[] => names.map((label) => (label === 'line' ? 'line' : { label, onPress: () => pressed(label) }));

test('a menu opens under its button, goes by arrows and letters, and closes before it acts', async () => {
  render(<Menu button={<Button label="More" />} items={items('Rename', 'Archive', 'line', 'Đổi agent', 'Remove', 'line')} />);
  expect(screen.queryByRole('menu')).toBeNull();
  button('More').focus();
  await userEvent.keyboard('{Enter}');
  expect(button('More').getAttribute('aria-expanded')).toBe('true');
  const item = (name: string) => screen.getByRole('menuitem', { name });
  expect(document.activeElement).toBe(item('Rename'));
  await userEvent.keyboard('{ArrowUp}');
  expect(document.activeElement).toBe(item('Remove'));
  await userEvent.keyboard('r');
  expect(document.activeElement).toBe(item('Rename'));
  await userEvent.keyboard('d');
  expect(document.activeElement).toBe(item('Đổi agent'));
  expect(document.querySelectorAll('hr')).toHaveLength(1);
  pressed.mockImplementationOnce(() => expect(document.activeElement).toBe(button('More')));
  await userEvent.keyboard('{Enter}');
  expect(pressed).toHaveBeenLastCalledWith('Đổi agent');
  expect(screen.queryByRole('menu')).toBeNull();
  expect(button('More').getAttribute('aria-expanded')).toBe('false');
});

test('a menu that is on its way out comes back by the arrow that opens it', async () => {
  let gone = () => {};
  const finished = new Promise<void>((done) => (gone = done));
  HTMLElement.prototype.getAnimations = () => [{ finished }] as never;
  try {
    render(<Menu button={<Button label="More" />} items={items('Rename')} />);
    button('More').focus();
    await userEvent.keyboard('{Enter}');
    await userEvent.click(button('More'));
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    button('More').focus();
    await userEvent.keyboard('{ArrowDown}');
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Rename' }));
    await act(async () => gone());
    expect(screen.getByRole('menu')).toBeTruthy();
  } finally {
    delete (HTMLElement.prototype as Partial<HTMLElement>).getAnimations;
  }
});

test('a button that is only a drawing with a hint says what its menu does too, gets the focus back, and opens nothing while it is off', async () => {
  const menu = (off: boolean) => <Menu button={<Button icon={Copy} hint="More" off={off} />} items={items('Rename')} />;
  const { rerender } = render(menu(false));
  expect([button('More').getAttribute('aria-haspopup'), button('More').getAttribute('aria-expanded')]).toEqual(['menu', 'false']);
  button('More').focus();
  await userEvent.keyboard('{Enter}');
  expect(button('More').getAttribute('aria-expanded')).toBe('true');
  pressed.mockImplementationOnce(() => expect(document.activeElement).toBe(button('More')));
  await userEvent.keyboard('{Enter}');
  expect(pressed).toHaveBeenLastCalledWith('Rename');
  rerender(menu(true));
  await userEvent.click(button('More'));
  expect(screen.queryByRole('menu')).toBeNull();
});

test('what a list reckons in code grows with the text as soon as its size is changed', async () => {
  let size = '16px';
  const styles = getComputedStyle;
  vi.stubGlobal('getComputedStyle', (of: Element) => (of === document.documentElement ? { getPropertyValue: () => size } : styles(of)));
  const measure = vi.fn();
  const rows = { measure };
  const { result } = renderHook(() => {
    const inText = useInText();
    useReckonedAnew(rows, inText);
    return inText;
  });
  expect(result.current(32)).toBe(32);
  measure.mockClear();
  size = '18px';
  document.documentElement.dataset.size = 'large';
  await waitFor(() => expect(result.current(32)).toBe(36));
  expect(measure).toHaveBeenCalledTimes(1);
  delete document.documentElement.dataset.size;
  vi.unstubAllGlobals();
});

test('an entry that opens others shows them in its place, by keys too, and is itself again the next time', async () => {
  const saves = { label: 'Save', items: [{ label: 'Page', onPress: () => pressed('Page') }, { label: 'Text', onPress: () => pressed('Text') }] };
  render(<Menu button={<Button label="More" />} items={[...items('Rename'), saves]} />);
  button('More').focus();
  await userEvent.keyboard('{Enter}{ArrowDown}{Enter}');
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Save', 'Page', 'Text']);
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Page' }));
  await userEvent.keyboard('{ArrowDown}{Enter}');
  expect(pressed).toHaveBeenLastCalledWith('Text');
  expect(screen.queryByRole('menu')).toBeNull();
  await userEvent.click(button('More'));
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'Save…']);
});

test('the name over what an entry opened leads back to that entry, by a press and by the arrow', async () => {
  const saves = { label: 'Save', items: [{ label: 'Page', onPress: () => pressed('Page') }] };
  render(<Menu button={<Button label="More" />} items={[...items('Rename', 'line'), saves, ...items('Archive')]} />);
  await userEvent.click(button('More'));
  for (const goBack of [() => userEvent.click(screen.getByRole('menuitem', { name: 'Back: Save' })), () => userEvent.keyboard('{ArrowLeft}')]) {
    await userEvent.click(screen.getByRole('menuitem', { name: 'Save…' }));
    await goBack();
    expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'Save…', 'Archive']);
    expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Save…' }));
  }
});

test('of three steps each way back leads to the one before, and the keys go on from there', async () => {
  const saves = { label: 'Save', items: items('Page', 'Text') as MenuItem[] };
  render(<Menu button={<Button label="Actions" />} items={[...items('Rename'), { label: 'More', items: [...items('Copy', 'line'), saves] }]} />);
  await userEvent.click(button('Actions'));
  await userEvent.click(screen.getByRole('menuitem', { name: 'More…' }));
  await userEvent.click(screen.getByRole('menuitem', { name: 'Save…' }));
  await userEvent.keyboard('{ArrowLeft}');
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['More', 'Copy', 'Save…']);
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Save…' }));
  await userEvent.keyboard('{ArrowUp}');
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Copy' }));
  await userEvent.keyboard('{ArrowLeft}');
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Rename', 'More…']);
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'More…' }));
});

test('the arrow on leads into an entry that opens others, and does nothing on one that acts or in the field', async () => {
  const entries = [...items('Rename'), { label: 'Save', items: items('Page') as MenuItem[] }, { label: 'Move', off: 'Nothing to move to', items: items('Away') as MenuItem[] }];
  const names = () => screen.getAllByRole('menuitem').map((item) => item.querySelector('bdi')!.textContent);
  const all = ['Rename', 'Save…', 'Move'];
  render(<Menu button={<Button label="More" />} items={entries} find />);
  await userEvent.click(button('More'));
  pressed.mockClear();
  screen.getByRole('searchbox').focus();
  await userEvent.keyboard('{ArrowRight}');
  expect(names()).toEqual(all);
  await userEvent.keyboard('{ArrowDown}{ArrowRight}');
  expect(names()).toEqual(all);
  expect(pressed).not.toHaveBeenCalled();
  await userEvent.keyboard('{End}{ArrowRight}');
  expect(names()).toEqual(all);
  await userEvent.keyboard('{ArrowUp}{ArrowRight}');
  expect(names()).toEqual(['Save', 'Page']);
  expect(document.activeElement).toBe(screen.getByRole('menuitem', { name: 'Page' }));
  await userEvent.keyboard('{ArrowLeft}');
  expect(names()).toEqual(all);
  document.documentElement.dir = 'rtl';
  try {
    await userEvent.keyboard('{ArrowRight}');
    expect(names()).toEqual(all);
    await userEvent.keyboard('{ArrowLeft}');
    expect(names()).toEqual(['Save', 'Page']);
  } finally {
    document.documentElement.removeAttribute('dir');
  }
});

test('why an entry cannot be pressed now stands under its name, and in the place of its fact', async () => {
  render(<Menu button={<Button label="More" />} items={[{ label: 'Compact', fact: '42%', off: 'When this turn is over', onPress: () => pressed('Compact') }]} />);
  await userEvent.click(button('More'));
  const item = screen.getByRole('menuitem', { name: /Compact/ });
  expect(item.querySelector('.told')!.textContent).toBe('CompactWhen this turn is over');
  expect(item.textContent).not.toContain('42%');
  pressed.mockClear();
  await userEvent.click(item);
  expect(pressed).not.toHaveBeenCalled();
});

test('the same press on the button opens a menu and closes it', async () => {
  render(<Menu button={<Button label="More" />} items={items('Rename')} />);
  await userEvent.click(button('More'));
  expect(screen.getByRole('menu')).toBeTruthy();
  expect(document.activeElement).toBe(button('More'));
  await userEvent.click(button('More'));
  expect(screen.queryByRole('menu')).toBeNull();
});

test('a menu with a field finds without accents, takes the first with Enter, and says when nothing is there', async () => {
  render(<Menu button={<Button label="Model" />} items={items('Opus 5.6', 'Kỹ hơn', 'Sonnet 5.6')} find />);
  await userEvent.click(button('Model'));
  await userEvent.keyboard('ky');
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['Kỹ hơn']);
  await userEvent.keyboard('zz');
  expect(screen.getByText('Nothing by that name')).toBeTruthy();
  await userEvent.keyboard('{Backspace}{Backspace}{Backspace}{Backspace}5.6{Enter}');
  expect(pressed).toHaveBeenLastCalledWith('Opus 5.6');
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('a menu that looks further adds what is found; Enter before the answer waits for it', async () => {
  const answers: ((items: MenuItem[]) => void)[] = [];
  const look = vi.fn((_: string) => new Promise<MenuItem[]>((done) => answers.push(done)));
  render(<Menu button={<Button label="Open" />} items={items('New terminal')} find="A file by its name" look={look} />);
  await userEvent.click(button('Open'));
  expect(screen.getByRole('searchbox', { name: 'A file by its name' })).toBe(document.activeElement);
  await userEvent.keyboard('ter');
  await vi.waitFor(() => expect(look.mock.calls).toEqual([['ter']]));
  await act(async () => answers[0]!([{ label: 'terminal.ts', onPress: () => pressed('terminal.ts') }]));
  expect(screen.getAllByRole('menuitem').map((item) => item.textContent)).toEqual(['New terminal', 'terminal.ts']);
  pressed.mockClear();
  await userEvent.keyboard('x{Enter}');
  await vi.waitFor(() => expect(look).toHaveBeenLastCalledWith('terx'));
  expect(pressed).not.toHaveBeenCalled();
  await act(async () => answers[1]!([{ label: 'terx.md', onPress: () => pressed('terx.md') }]));
  expect(pressed.mock.calls).toEqual([['terx.md']]);
  expect(screen.queryByRole('dialog')).toBeNull();
});

test('what was written stays when it could not be sent', async () => {
  const send = vi.fn(async (_: string) => {});
  send.mockRejectedValueOnce(new Error('No connection'));
  render(<AskMore about="Request changes…" keptAs="test" onSend={send} />);
  await userEvent.click(button('Request changes…'));
  await userEvent.keyboard('  slower is fine{Enter}');
  expect((await screen.findByRole('alert')).textContent).toBe('No connection');
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('  slower is fine');
  await userEvent.click(button('Send'));
  expect(send).toHaveBeenLastCalledWith('slower is fine');
  expect(screen.queryByRole('dialog')).toBeNull();
  await userEvent.click(button('Request changes…'));
  expect(screen.getByRole<HTMLTextAreaElement>('textbox').value).toBe('');
});

test('choosing, switching and writing say what is there now', async () => {
  const change = vi.fn();
  render(
    <>
      <Choice name="Look" value="day" options={[{ value: 'day', label: 'Day' }, { value: 'night', label: 'Night' }]} onChange={change} />
      <Switch label="Ring" on={false} onChange={change} />
      <Switch label="Helpers" on off="Codex always starts them" onChange={change} />
      <Field label="Stops at" kind="number" unit="%" value="8" wrong="Between 1 and 100" onChange={change} />
    </>,
  );
  expect(within(screen.getByRole('radiogroup', { name: 'Look' })).getByRole<HTMLInputElement>('radio', { name: 'Day' }).checked).toBe(true);
  await userEvent.click(screen.getByRole('radio', { name: 'Night' }));
  await userEvent.click(screen.getByRole('switch', { name: /Ring/ }));
  await userEvent.click(screen.getByRole('switch', { name: /Helpers/ }));
  await userEvent.type(screen.getByRole('textbox', { name: 'Stops at' }), '0');
  expect(change.mock.calls).toEqual([['night'], [true], ['80']]);
  expect(screen.getByRole('alert').textContent).toBe('Between 1 and 100');
});

test('a row opens what it names, and a button at its end only does its own', async () => {
  const [open, more] = [vi.fn(), vi.fn()];
  render(<><Row name="First" onPress={open} end={<Button label="More" onPress={more} />} /><Row name="Second" href="/chat/2" on /><Row name="Third" /></>);
  await userEvent.click(button('More'));
  expect(open).not.toHaveBeenCalled();
  await userEvent.click(button('First'));
  expect(open).toHaveBeenCalledTimes(1);
  const link = screen.getByRole('link', { name: 'Second' });
  expect([link.getAttribute('href'), link.getAttribute('aria-current')]).toEqual(['/chat/2', 'page']);
  expect(screen.queryByRole('button', { name: 'Third' })).toBeNull();
});

test('a fold draws what is in it only while it is open', async () => {
  const Kept = () => {
    const [open, setOpen] = useState(false);
    return <Fold name="Worked for 89 min" open={open} onOpen={setOpen}>12 files</Fold>;
  };
  render(<Kept />);
  expect(screen.queryByText('12 files')).toBeNull();
  await userEvent.click(button('Worked for 89 min'));
  expect(screen.getByText('12 files')).toBeTruthy();
  expect(button('Worked for 89 min').getAttribute('aria-expanded')).toBe('true');
});

test('the fuse is as long as the cache time that is left, low when almost gone, and cold without any', () => {
  const at = (it: Element) => [(it as HTMLElement).style.getPropertyValue('--left'), 'working' in (it as HTMLElement).dataset, 'cold' in (it as HTMLElement).dataset, 'low' in (it as HTMLElement).dataset];
  const { container } = render(<><Fuse left={0.4} /><Fuse left={0.02} /><Fuse working left={0.02} /><Fuse /><Fuse left={0} /></>);
  expect([...container.children].map(at)).toEqual([['0.4', false, false, false], ['0.02', false, false, true], ['0.02', true, false, false], ['0', false, true, false], ['0', false, true, false]]);
});

test('an agent we do not know has the mark its card brings, or is a letter', async () => {
  const marked = { ...agent('own:lantern', 'Lantern'), mark: { path: 'M4 4h16v16H4z', box: 32, colour: '#ffaa00' } };
  const { fetch } = globalThis;
  coreOf({ '/api/agents': agentsOf(marked, agent('own:plain', 'Plain')) });
  render(<><Logo of="claude" /><Logo of="scripted" /><Logo of="own:lantern" /><Logo of="own:plain" /></>);
  expect(screen.getByRole('img', { name: 'Claude' }).style.getPropertyValue('--day')).toMatch(/claude.*\.svg/);
  const lantern = await screen.findByRole('img', { name: 'Lantern' });
  expect([lantern.getAttribute('viewBox'), lantern.firstElementChild!.getAttribute('d')]).toEqual(['0 0 32 32', marked.mark.path]);
  expect(screen.getByRole('img', { name: 'Plain' }).textContent).toBe('P');
  expect(screen.getByRole('img', { name: 'scripted' }).textContent).toBe('S');
  vi.stubGlobal('fetch', fetch);
});

test('a mark stands thirty times on a page without a name in it that another could take', () => {
  const { container } = render(<>{Array.from({ length: 30 }, (_, at) => <Logo key={at} of="antigravity" />)}</>);
  expect([container.children.length, container.querySelectorAll('[id], svg').length]).toEqual([30, 0]);
});

test('a dialog closes by Esc and beside it, and a press in it does not', async () => {
  const close = vi.fn();
  render(<Dialog name="Drop it?" open onClose={close} answers={<Button label="Drop" />}>Four files are lost.</Dialog>);
  const dialog = screen.getByRole('dialog', { name: 'Drop it?' });
  await userEvent.click(screen.getByText('Four files are lost.'));
  expect(close).not.toHaveBeenCalled();
  await userEvent.click(dialog);
  fireEvent(dialog, new Event('close'));
  expect(close).toHaveBeenCalledTimes(2);
});

test('a tip waits for the first, not for the next one, and goes when something is pressed', () => {
  vi.useFakeTimers();
  render(<><Tip text="Copy the answer"><button>a</button></Tip><Tip text="Branch off"><button>b</button></Tip></>);
  const tip = () => document.querySelector<HTMLElement>('.tip[data-shown]')?.textContent;
  const over = (name: string) => fireEvent.pointerOver(button(name), { pointerType: 'mouse' });
  over('a');
  expect(tip()).toBeUndefined();
  vi.advanceTimersToNextTimer();
  expect(tip()).toBe('Copy the answer');
  fireEvent.pointerOut(button('a'), { pointerType: 'mouse' });
  expect(tip()).toBeUndefined();
  over('b');
  vi.advanceTimersByTime(0);
  expect(tip()).toBe('Branch off');
  fireEvent.pointerDown(button('b'));
  expect(tip()).toBeUndefined();
  cleanup();
  render(<Tip text="Not under a finger"><button>c</button></Tip>);
  fireEvent.pointerOver(button('c'), { pointerType: 'touch' });
  vi.runAllTimers();
  expect(tip()).toBeUndefined();
});

test('the tip of the keyboard is not replaced by one the mouse asked for before, and goes with what it is for', () => {
  vi.useFakeTimers();
  // No tip went just before: the mouse has to rest.
  vi.advanceTimersByTime(1000);
  const { rerender } = render(<><Tip text="By the mouse"><button>a</button></Tip><b>b</b></>);
  const tip = () => document.querySelector<HTMLElement>('.tip[data-shown]')?.textContent;
  fireEvent.pointerOver(button('a'), { pointerType: 'mouse' });
  showByKey(screen.getByText('b'), 'By the keyboard');
  vi.runAllTimers();
  expect(tip()).toBe('By the keyboard');
  fireEvent.pointerOut(button('a'), { pointerType: 'mouse' });
  fireEvent.pointerOver(button('a'), { pointerType: 'mouse' });
  vi.runAllTimers();
  expect(tip()).toBe('By the mouse');
  rerender(<b>b</b>);
  expect(tip()).toBeUndefined();
});

test('code gets its colours by kind; a language nobody knows gets none', async () => {
  const [line] = (await piecesOf("const wait = 60; // rest", 'ts'))!;
  expect(line!.filter(({ kind }) => kind).map(({ text, kind }) => [text.trim(), kind])).toEqual([['const', 'key'], ['60', 'num'], ['// rest', 'note']]);
  expect(await piecesOf('x', 'no-such')).toBeNull();
});

test('a key works outside a field, and with one held also in it', async () => {
  const [next, find] = [vi.fn(), vi.fn()];
  const Page = () => {
    useKey('N', next);
    useKey('mod+K', find, { inFields: true });
    return <><input aria-label="field" /><input type="radio" aria-label="one of two" /></>;
  };
  render(<Page />);
  const held = /mac/i.test(navigator.platform) ? 'Meta' : 'Control';
  await userEvent.click(screen.getByRole('radio'));
  await userEvent.keyboard('n');
  await userEvent.keyboard(`{${held}>}n{/${held}}`);
  await userEvent.click(screen.getByRole('textbox'));
  await userEvent.keyboard('n');
  await userEvent.keyboard(`{${held}>}k{/${held}}`);
  expect([next.mock.calls.length, find.mock.calls.length]).toEqual([1, 1]);
});

test('the name of a switch is its label; what it does is told after it', () => {
  render(<Switch label="Fold early" hint="Costs nothing" on onChange={() => {}} />);
  expect(screen.getByRole('switch', { name: 'Fold early', description: 'Costs nothing' })).toBeTruthy();
});

test('a dialog of a panel nobody sees does not hold the page; it asks once the panel is there, and says no to nothing meanwhile', () => {
  const no = vi.fn();
  const at = (isOnScreen: boolean) => <OnScreen value={isOnScreen}><Dialog name="Delete?" open onClose={no} answers={null} /></OnScreen>;
  const { container, rerender } = render(at(false));
  const isOpen = () => container.querySelector('dialog')!.open;
  const seen = [isOpen()];
  for (const next of [true, false, true]) {
    rerender(at(next));
    seen.push(isOpen());
  }
  expect([seen, no.mock.calls.length]).toEqual([[false, true, false, true], 0]);
});
