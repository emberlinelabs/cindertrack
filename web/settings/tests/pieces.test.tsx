import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { go } from '../../frame/place.ts';
import { dropAll, failed, lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { Field } from '../../parts/field.tsx';
import { setLanguage } from '../../words/words.ts';
import { Notifications } from '../rings-here.tsx';
import { useSettings } from '../ask.ts';
import { Advanced, AsAll, Form, GiveBack, Line, Part, Sought, TextLine } from '../pieces.tsx';
import { coreOf, keepsSettings, settings, values } from './help.ts';

beforeEach(async () => {
  sessionStorage.clear();
  await setLanguage('en');
  openLive({ open: openFake });
});
afterEach(() => {
  cleanup();
  closeLive();
  dropAll();
  vi.unstubAllGlobals();
});
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

function Lamps() {
  const [all, setAll] = useState<string[]>([]);
  const [name, setName] = useState<string | null>(null);
  return (
    <Part
      name="Lamps" onAdd={() => setName('')} none={all.length === 0 && 'No lamps yet'}
      form={name !== null && (
        <Form act="Hang it" off={name === ''} onDo={() => { setAll([...all, name]); setName(null); }} onLeave={() => setName(null)}><Field look="row" label="Name" value={name} onChange={setName} /></Form>
      )}
    >
      {all.map((one) => <Line key={one} name={one} />)}
    </Part>
  );
}

test('an empty list says what will stand there with the one way to add; its form opens in place, takes the first letter at once, and Enter does what its button does', async () => {
  render(<Lamps />);
  expect(screen.getByText('No lamps yet')).toBeTruthy();
  await press('Add…');
  expect(screen.queryByText('No lamps yet')).toBeNull();
  await userEvent.keyboard('{Enter}');
  expect(screen.getByLabelText('Name'), 'without a name nothing is hung').toBeTruthy();
  await userEvent.keyboard('Tide{Enter}');
  expect(screen.getByText('Tide')).toBeTruthy();
  expect(screen.queryByLabelText('Name')).toBeNull();
  expect(screen.getAllByRole('button', { name: 'Add…' }), 'the same button, now in the head').toHaveLength(1);
  await press('Add…');
  expect(screen.getByRole('button', { name: 'Add…' }).getAttribute('aria-disabled'), 'one at a time').toBe('true');
  await press('Cancel');
  expect(screen.queryByLabelText('Name')).toBeNull();
});

test('a text says that it is kept once one leaves its field, and not when the core has refused it or nothing was changed', async () => {
  let isRefused = true;
  const onKeep = vi.fn(async (_: string) => !isRefused);
  function Kept() {
    const [value, setValue] = useState('main');
    return <TextLine label="Branch" value={value} onKeep={async (next) => { const isKept = await onKeep(next); if (isKept) setValue(next); return isKept; }} />;
  }
  render(<Kept />);
  const field = screen.getByLabelText<HTMLInputElement>('Branch');
  await userEvent.click(field);
  await userEvent.tab();
  expect(onKeep).not.toHaveBeenCalled();
  await userEvent.type(field, '-2');
  await userEvent.tab();
  await waitFor(() => expect(onKeep).toHaveBeenCalledWith('main-2'));
  expect([field.value, screen.queryByText('Saved')]).toEqual(['main-2', null]);
  isRefused = false;
  await userEvent.type(field, '1{Enter}');
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(onKeep).toHaveBeenCalledTimes(2);
  await userEvent.type(field, '0');
  expect(screen.queryByText('Saved'), 'what is typed now is not').toBeNull();
});

test('a form does its act once, however often Enter and its button are pressed meanwhile, and can be sent again after a refusal', async () => {
  const answers: ((isRefused: boolean) => void)[] = [];
  const onDo = vi.fn(() => new Promise<void>((resolve, reject) => { answers.push((isRefused) => (isRefused ? reject(new Error('The disk is full')) : resolve())); }));
  render(<Form act="Make it" onDo={onDo} onLeave={() => {}}><Field look="row" label="Name" value="CI" onChange={() => {}} /></Form>);
  await userEvent.type(screen.getByLabelText('Name'), '{Enter}{Enter}');
  await press('Make it');
  expect(onDo).toHaveBeenCalledTimes(1);
  await inReact(async () => answers[0]!(true));
  const why = screen.getByRole('alert');
  expect(why.textContent).toContain('Not saved: The disk is full');
  expect(screen.getByRole('button', { name: 'Make it' }).compareDocumentPosition(why) & Node.DOCUMENT_POSITION_FOLLOWING, 'it pushes no button away').toBeTruthy();
  await press('Make it');
  await userEvent.type(screen.getByLabelText('Name'), '{Enter}');
  expect(onDo).toHaveBeenCalledTimes(2);
  expect(screen.queryByRole('alert'), 'gone while it is tried again').toBeNull();
  await inReact(async () => answers[1]!(false));
});

test('what is typed while a text is being kept is kept after it once the field is left; Enter and leaving at once keep it one time', async () => {
  const answers: (() => void)[] = [];
  const onKeep = vi.fn((_: string) => new Promise<boolean>((resolve) => { answers.push(() => resolve(true)); }));
  function Kept() {
    const [value, setValue] = useState('main');
    return <TextLine label="Branch" value={value} onKeep={async (next) => { await onKeep(next); setValue(next); }} />;
  }
  render(<Kept />);
  const field = screen.getByLabelText<HTMLInputElement>('Branch');
  await userEvent.type(field, '-2{Enter}');
  await userEvent.tab();
  expect(onKeep.mock.calls).toEqual([['main-2']]);
  await userEvent.type(field, '3');
  await userEvent.tab();
  expect(onKeep, 'one after the other').toHaveBeenCalledTimes(1);
  await inReact(async () => answers[0]!());
  await waitFor(() => expect(onKeep.mock.calls).toEqual([['main-2'], ['main-23']]));
  await inReact(async () => answers[1]!());
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(field.value).toBe('main-23');

  // Back to what stood there at first: that is a change too by now.
  await userEvent.type(field, '4{Enter}');
  await userEvent.clear(field);
  await userEvent.type(field, 'main-23');
  await userEvent.tab();
  await inReact(async () => answers[2]!());
  await waitFor(() => expect(onKeep).toHaveBeenLastCalledWith('main-23'));
  await inReact(async () => answers[3]!());
  // Whoever still writes is not interrupted.
  await userEvent.type(field, '5{Enter}');
  await userEvent.type(field, '6');
  await inReact(async () => answers[4]!());
  expect([field.value, onKeep.mock.calls.length]).toEqual(['main-2356', 5]);
});

test('"Saved" stands in the place of the unit for a few seconds only', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  try {
    function Kept() {
      const [value, setValue] = useState('5');
      return <TextLine label="Rests after" unit="minutes" value={value} onKeep={(next) => setValue(next)} />;
    }
    render(<Kept />);
    await userEvent.type(screen.getByLabelText('Rests after'), '0{Enter}');
    expect(await screen.findByText('Saved')).toBeTruthy();
    expect(screen.queryByText('minutes')).toBeNull();
    await inReact(() => vi.advanceTimersByTimeAsync(4000));
    expect([screen.queryByText('Saved'), screen.queryByText('minutes') !== null]).toEqual([null, true]);
  } finally {
    vi.useRealTimers();
  }
});

test('what stands folded as advanced opens for whoever looked for one of its rows', async () => {
  const Page = ({ text }: { text?: string }) => <Sought value={text === undefined ? null : { text }}><Advanced about={['Fonts']} holds={['settings.look.fonts']}><p>rare</p></Advanced></Sought>;
  const { rerender } = render(<Page />);
  expect(screen.queryByText('rare')).toBeNull();
  rerender(<Page text="Colours" />);
  expect(screen.queryByText('rare')).toBeNull();
  rerender(<Page text="Fonts" />);
  expect(await screen.findByText('rare')).toBeTruthy();
});

test('each page remembers for itself whether that stood open', async () => {
  const Page = () => <Advanced about={['Fonts']} holds={[]}><p>rare</p></Advanced>;
  const on = (page: string) => { go({ view: 'settings', page }); return render(<Page />); };
  const { unmount } = on('look');
  await press('Advanced Fonts');
  expect(screen.getByText('rare')).toBeTruthy();
  unmount();
  const other = on('server');
  expect(screen.queryByText('rare')).toBeNull();
  other.unmount();
  on('look');
  expect(screen.getByText('rare')).toBeTruthy();
});

test('notifications: what they are about is kept for all devices, what one hears of them only here', async () => {
  const sent = coreOf(keepsSettings(settings()));
  render(<Notifications />);
  await userEvent.click(await screen.findByRole('switch', { name: 'Each time a turn ends' }));
  await waitFor(() => expect(sent.map(({ body }) => body)).toEqual([{ set: { ringsFor: { ...values.ringsFor, done: true } } }]));
  await inReact(() => userEvent.click(screen.getByRole('switch', { name: 'Play a sound' })));
  expect(screen.getByRole<HTMLInputElement>('switch', { name: 'Play a sound' }).checked).toBe(true);
  expect(sent).toHaveLength(1);
});

test.each(['Hide the content', 'A goal is ready for review'])('a refused change of the notifications says why: %s', async (name) => {
  coreOf({ ...keepsSettings(), 'POST /api/settings': () => Response.json({ error: { code: 'failed', text: 'The disk is full' } }, { status: 500 }) });
  render(<Notifications />);
  await userEvent.click(await screen.findByRole('switch', { name: new RegExp(`^${name}`) }));
  const why = (await screen.findByText('Not saved: The disk is full')).closest('[role=alert]')!;
  expect([why.parentElement!.className, why.nextElementSibling], 'last on the page').toEqual(['leaf', null]);
});

/** One setting with the way back in a row, or beside the name of a part. */
function OneSetting({ project = null, isHead = false }: { project?: string | null; isHead?: boolean }) {
  const settings = useSettings(project);
  const its = { settings, names: ['thoughts' as const], of: 'Thoughts' };
  return isHead ? <Part name="Thoughts" aside={<AsAll {...its} />} /> : <Line name="Thoughts" back={<GiveBack {...its} />} />;
}
test.each([[null, 'Reset to default', 'Thoughts: reset to default'], ['p', 'Same as all', 'Thoughts: same as all projects again']] as const)('the way back says in words what became of which setting, and can be undone: project %s', async (project, words, told) => {
  const where = `/api/settings${project ? '?project=p' : ''}`;
  let now = settings({ values: { ...values, thoughts: !values.thoughts }, own: ['thoughts'], ...(project && { all: values }) });
  const sent = coreOf({ [where]: () => now, 'POST /api/settings': ({ set, giveBack = [] }: { set?: object; giveBack?: string[] }) => ({ ...(now = { ...now, own: set && Object.keys(set).length > 0 ? ['thoughts'] : [], values: giveBack.length > 0 ? values : { ...values, ...set } }), moved: null }) });
  render(<OneSetting project={project} />);
  await userEvent.click(await screen.findByRole('button', { name: words }));
  await waitFor(() => expect(lastNote()?.text).toBe(told));
  expect(screen.queryByRole('button', { name: words }), 'nothing is left to give back').toBe(null);
  await inReact(() => takeBack(lastNote()!, failed));
  expect(sent.at(-1)!.body).toEqual({ set: { thoughts: !values.thoughts }, giveBack: [], ...(project && { project }) });
  expect(await screen.findByRole('button', { name: words })).toBeTruthy();
});

test('beside the name of a part the way back is written out, for a phone has no way to explain a mark', async () => {
  coreOf({ '/api/settings': settings({ own: ['thoughts'] }) });
  render(<OneSetting isHead />);
  expect((await screen.findByRole('button', { name: 'Reset to default: Thoughts' })).textContent).toBe('Reset to default');
});
