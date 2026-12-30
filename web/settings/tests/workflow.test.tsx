import { act as inReact, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { WorkflowSchema, type Step, type Workflow } from '../../../protocol/workflows.ts';
import { go } from '../../frame/place.ts';
import { lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { HowItWorks } from '../how-it-works.tsx';
import { wayThrough } from '../../../protocol/way-through.ts';
import { change, copyOf, fits, freeName, main, move, newStep, next, put, samples, take, trialsOf, use } from '../workflow-tree.ts';
import { agent, agentsOf, coreOf, keepsSettings, settings, values } from './help.ts';

beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  inReact(() => void FakeSocket.last.greets());
});
afterEach(() => {
  cleanup();
  closeLive();
  vi.unstubAllGlobals();
});

const risk: Workflow = { id: 'w', name: 'By risk', ...samples.risk('Good?') };
const kindsOf = (steps: Step[]): unknown[] => steps.map((step) => (step.kind === 'branch' ? step.cases.map((one) => kindsOf(one.steps)) : step.kind));
const fork = risk.steps[1] as Extract<Step, { kind: 'branch' }>;
const [delicate, big, small] = fork.cases.map(({ id }) => id) as [string, string, string];

test('every sample is a workflow the core takes, and so is a copy under new ids', () => {
  for (const [name, sample] of Object.entries(samples)) expect(WorkflowSchema.safeParse({ id: 'w', name, ...sample('Good?') }).success, name).toBe(true);
  const copy = copyOf(risk, 'Other');
  expect(kindsOf(copy.steps)).toEqual(kindsOf(risk.steps));
  expect(copy.steps[0]!.id).not.toBe(risk.steps[0]!.id);
  expect([freeName('By risk', ['by risk', 'By risk 2']), freeName('New', [])]).toEqual(['By risk 3', 'New']);
});

test('steps are laid, moved into another way and taken away; the last landing stays, and nothing comes behind one', () => {
  const ask = newStep('ask', 'Sure?');
  const more = put(risk, ask, { list: main, at: 1 });
  expect(kindsOf(more.steps)).toEqual(['run', 'ask', [['check', 'check', 'ask'], ['check'], ['land']], 'land']);
  expect(kindsOf(move(more, ask.id, { list: small, at: 0 }).steps)).toEqual(['run', [['check', 'check', 'ask'], ['check'], ['ask', 'land']], 'land']);
  expect(kindsOf(move(more, ask.id, { list: main, at: 3 }).steps)).toEqual(['run', [['check', 'check', 'ask'], ['check'], ['land']], 'ask', 'land']);
  expect(kindsOf(take(more, ask.id).steps)).toEqual(kindsOf(risk.steps));
  expect([fits(risk, 'run', { list: main, at: 3 }), fits(risk, 'run', { list: small, at: 1 }), fits(risk, 'land', { list: big, at: 1 }), fits(risk, 'land', { list: main, at: 1 }), fits(risk, 'land', { list: small, at: 0 })]).toEqual([false, false, true, false, false]);
  expect([next(more, ask.id, -1), next(more, risk.steps[0]!.id, -1), next(more, fork.id, 1)]).toEqual([{ list: main, at: 0 }, null, null]);
});

test('up and down lead through every place a step may stand, into the ways of a branch and out of them', () => {
  const ask = newStep('ask', 'Sure?');
  const seen = (from: Workflow, by: 1 | -1) => {
    const all: string[] = [];
    for (let [its, to] = [from, next(from, ask.id, by)]; to; to = next(its, ask.id, by)) {
      its = move(its, ask.id, to);
      all.push(JSON.stringify(kindsOf(its.steps)).replaceAll('"', ''));
    }
    return all;
  };
  const two: Workflow = { ...risk, steps: [ask, { ...fork, cases: [{ ...fork.cases[0]!, steps: [newStep('run', '')] }, fork.cases[2]!] }, risk.steps[2]!] };
  const down = seen(two, 1);
  expect(down).toEqual(['[[[ask,run],[land]],land]', '[[[run,ask],[land]],land]', '[[[run],[ask,land]],land]', '[[[run],[land]],ask,land]']);
  expect(seen(move(two, ask.id, { list: main, at: 2 }), -1)).toEqual([...down.slice(0, -1).reverse(), '[ask,[[run],[land]],land]']);
});

test('no list takes more steps than the core does, but in a full one they can still change places', () => {
  let full = risk;
  while (fits(full, 'run', { list: main, at: 0 })) full = put(full, newStep('run', ''), { list: main, at: 0 });
  expect([full.steps.length, WorkflowSchema.safeParse(full).success]).toEqual([20, true]);
  expect(next(full, full.steps[0]!.id, 1)).toEqual({ list: main, at: 2 });
  expect(move(full, fork.cases[1]!.steps[0]!.id, { list: main, at: 0 })).toBe(full);
});

test('branches lie two deep and never in themselves', () => {
  const inner = newStep('branch', '') as Extract<Step, { kind: 'branch' }>;
  const two = put(risk, inner, { list: big, at: 1 });
  expect(WorkflowSchema.safeParse(two).success).toBe(true);
  expect(fits(two, 'branch', { list: inner.cases[0]!.id, at: 0 })).toBe(false);
  expect(fits(two, two.steps[1]!, { list: inner.cases[0]!.id, at: 0 }, true)).toBe(false);
  expect(move(two, fork.id, { list: big, at: 0 })).toBe(two);
});

test('what must be used goes to one agent or to whoever works, once', () => {
  const check = fork.cases[0]!.steps[0]!;
  const its = use(use(use(risk, null, 'verify'), null, 'verify'), check.id, 'github');
  expect(its.uses).toEqual(['lean', 'verify']);
  expect(((its.steps[1] as typeof fork).cases[0]!.steps[0] as { uses: string[] }).uses).toEqual(['github']);
  expect(use(its, null, 'verify', false).uses).toEqual(['lean']);
  expect((change(risk, risk.steps[0]!, { fails: 'on' }).steps[0] as { fails: string }).fails).toBe('on');
});

test('a workflow can be tried with each file and command it asks about', () => {
  const its = change(risk, fork, { cases: [{ ...fork.cases[0]!, when: { kind: 'files', files: ['web/**'] } }, { ...fork.cases[1]!, when: { kind: 'command', command: './big.sh' } }, fork.cases[2]!] });
  expect(trialsOf(its).map(({ name }) => name)).toEqual(['small', 'large', 'risky', 'failed', { files: 'web/**' }, { command: './big.sh' }]);
});

const desk = { '/api/agent-files/skills': [], '/api/agent-files/servers': { servers: [], troubles: [] }, '/api/agents': agentsOf(agent('a', 'Ay')) };
const card = (name: RegExp) => screen.getAllByRole('button', { name });

test('one is made from a sample, opens on its own page, and is chosen among the levels', async () => {
  const user = userEvent.setup();
  const core = keepsSettings();
  coreOf({ ...core, ...desk });
  const { rerender } = render(<HowItWorks />);
  await user.click(await screen.findByRole('button', { name: 'New workflow' }));
  await user.click(await screen.findByRole('menuitem', { name: /^By risk/ }));
  await waitFor(() => expect(core['/api/settings']().values.workflows.map(({ name }) => name)).toEqual(['By risk']));
  const { id } = core['/api/settings']().values.workflows[0]!;
  await waitFor(() => expect(location.pathname).toBe(`/settings/work%3A${id}`));
  await user.click(screen.getByRole('radio', { name: /^By risk/ }));
  await waitFor(() => expect(core['/api/settings']().values.workflow?.id).toBe(id));
  rerender(<HowItWorks at={id} />);
  expect(await screen.findByRole('heading', { name: 'By risk' })).toBeTruthy();
  expect(await screen.findByText('In use')).toBeTruthy();
  inReact(() => go({ view: 'settings', page: 'work' }));
});

test('the way of a change is told in words, and another change takes another way', async () => {
  const user = userEvent.setup();
  coreOf({ ...keepsSettings(settings({ values: { ...values, workflows: [risk] } })), ...desk });
  render(<HowItWorks at="w" />);
  expect(await screen.findByText('3 of 8 steps, no other agent, then it merges by itself')).toBeTruthy();
  await user.click(screen.getByRole('radio', { name: 'Sign-in changed' }));
  expect(screen.getByText('6 of 8 steps, 2 other agents, asks you once, then you press Create PR')).toBeTruthy();
});

test('a way that runs no tests and merges by itself counts those of the project, and one without a landing of its own says whose it takes', async () => {
  const [ask, end] = [newStep('ask', 'Good?'), newStep('land', '')];
  const its = (how: 'alone' | null): Workflow => ({ id: how ?? 'plain', name: how ?? 'plain', uses: [], steps: [ask, { ...end, how } as Step] });
  coreOf({ ...keepsSettings(settings({ values: { ...values, workflows: [its('alone'), its(null)] } })), ...desk });
  const { rerender } = render(<HowItWorks at="alone" />);
  expect(await screen.findByText('4 of 4 steps, no other agent, asks you once, then it merges by itself')).toBeTruthy();
  rerender(<HowItWorks at="plain" />);
  expect(await screen.findByText('3 of 3 steps, no other agent, asks you once, then it lands as the project has it')).toBeTruthy();
});

test('pictures are asked of whoever tries a change, by a switch that is off at first and goes with the task', async () => {
  const user = userEvent.setup();
  const trial = { ...newStep('check', ''), does: 'try' } as Extract<Step, { kind: 'check' }>;
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ id: 'w', name: 'Mine', uses: [], steps: [trial, newStep('land', '')] }] } }));
  coreOf({ ...core, ...desk });
  render(<HowItWorks at="w" />);
  const kept = () => core['/api/settings']().values.workflows[0]!.steps[0] as typeof trial;
  await user.click(await screen.findByRole('button', { name: /^Another agent.*Any agent, tries to break it/ }));
  const wants = await screen.findByRole('switch', { name: /^With pictures/ });
  expect((wants as HTMLInputElement).checked).toBe(false);
  await user.click(wants);
  await waitFor(() => expect(kept().pictures).toBe(true));
  expect(await screen.findByRole('button', { name: /tries to break it, with pictures/ })).toBeTruthy();
  await user.click(screen.getByRole('button', { name: /^Task: / }));
  await user.click(await screen.findByRole('menuitemradio', { name: 'Reviews the change' }));
  await waitFor(() => expect([kept().does, kept().pictures]).toEqual(['read', false]));
  expect(screen.queryByRole('switch', { name: /^With pictures/ })).toBeNull();
});

test('of the samples only the one for screens asks for pictures, and only where files of the interface change', () => {
  const way = (sample: keyof typeof samples, path: string) => wayThrough({ steps: samples[sample]('Good?').steps }, { files: [{ path, added: 3, removed: 0 }], hasFailed: false, said: {}, needsTests: false }).checks;
  expect(way('screens', 'src/list/Row.tsx').map((one) => (one.kind === 'check' ? `${one.does}${one.pictures ? ' with pictures' : ''}` : one.kind))).toEqual(['run', 'read', 'try with pictures', 'ask']);
  expect(way('screens', 'src/server.go').map(({ kind }) => kind)).toEqual(['run']);
  for (const name of ['risk', 'saver', 'balanced', 'thorough'] as const) expect(JSON.stringify(samples[name]('Good?')), name).not.toContain('pictures');
});

test('changes that follow each other quicker than the core keeps them are all kept', async () => {
  const user = userEvent.setup();
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ ...risk, uses: [], steps: [risk.steps[2]!] }] } }));
  const waits: (() => void)[] = [];
  const kept = core['POST /api/settings'];
  coreOf({ ...core, ...desk, 'POST /api/settings': async (wish: Parameters<typeof kept>[0]) => { await new Promise<void>((resolve) => waits.push(resolve)); return kept(wish); } });
  const goes = async () => { await waitFor(() => expect(waits.length).toBeGreaterThan(0)); waits.shift()!(); };
  render(<HowItWorks at="w" />);
  const shelf = await screen.findByRole('region', { name: /^Drag one/, hidden: true });
  const press = (name: string) => user.click(within(shelf).getByText(name));
  await press('Ask me');
  await press('Run a command');
  await goes();
  await waitFor(() => expect(core['/api/settings']().values.workflows[0]!.steps).toHaveLength(2));
  await press('Another agent');
  await goes();
  await goes();
  await waitFor(() => expect(kindsOf(core['/api/settings']().values.workflows[0]!.steps)).toEqual(['ask', 'run', 'check', 'land']));
});

test('a name that another one has is refused where it is typed, and a sample that is called like a level gets one of its own', async () => {
  const user = userEvent.setup();
  const core = keepsSettings(settings({ values: { ...values, workflows: [risk, copyOf(risk, 'Other')] } }));
  const sent = coreOf({ ...core, ...desk });
  const { rerender } = render(<HowItWorks at="w" />);
  const name = await screen.findByRole('textbox', { name: 'Name' });
  await user.clear(name);
  await user.type(name, 'other{Enter}');
  expect((await screen.findByText('There is one of that name already.')).getAttribute('role')).toBe('alert');
  expect(sent).toEqual([]);
  rerender(<HowItWorks />);
  await user.click(await screen.findByRole('button', { name: 'New workflow' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Frugal/ }));
  await waitFor(() => expect(core['/api/settings']().values.workflows.at(-1)!.name).toBe('Frugal 2'));
  inReact(() => go({ view: 'settings', page: 'work' }));
});

test('where a step has another agent look and helpers were off, the page says that they are on now', async () => {
  const user = userEvent.setup();
  coreOf({ ...keepsSettings(settings({ values: { ...values, workflows: [risk] } }), 'delegation'), ...desk });
  render(<HowItWorks at="w" />);
  await user.click(within(await screen.findByRole('region', { name: /^Drag one/, hidden: true })).getByText('Another agent'));
  expect(await screen.findByText(/so giving work is on now/)).toBeTruthy();
});

test('a step is added with a press, changed, moved and removed without a mouse, and Undo brings it back', async () => {
  const user = userEvent.setup();
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ ...risk, uses: [], steps: [risk.steps[0]!, risk.steps[2]!] }] } }));
  coreOf({ ...core, ...desk });
  const now = () => kindsOf(core['/api/settings']().values.workflows[0]!.steps);
  render(<HowItWorks at="w" />);
  await user.click((await screen.findAllByRole('button', { name: 'Add a step here' }))[1]!);
  await user.click(await screen.findByRole('menuitem', { name: 'Ask me' }));
  await waitFor(() => expect(now()).toEqual(['run', 'ask', 'land']));
  await user.click(card(/^Ask me/).at(-1)!);
  const set = await screen.findByRole('dialog', { name: 'Ask me' });
  await user.click(within(set).getByRole('button', { name: 'Earlier' }));
  await waitFor(() => expect(now()).toEqual(['ask', 'run', 'land']));
  await user.click(screen.getByRole('button', { name: 'Undo' }));
  await waitFor(() => expect(now()).toEqual(['run', 'ask', 'land']));
  await user.click(card(/^Run a command/).at(-1)!);
  const run = await screen.findByRole('dialog', { name: 'Run a command' });
  await user.type(within(run).getByRole('textbox', { name: 'Command' }), 'npm run lint{Enter}');
  await waitFor(() => expect(core['/api/settings']().values.workflows[0]!.steps[0]).toMatchObject({ command: 'npm run lint' }));
  await user.click(within(run).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(now()).toEqual(['ask', 'land']));
});

test('a step is dragged onto the line between two others, and a skill onto the agent that must use it', async () => {
  const core = keepsSettings(settings({ values: { ...values, workflows: [risk] } }));
  coreOf({ ...core, ...desk });
  const now = () => core['/api/settings']().values.workflows[0]!;
  const { container } = render(<HowItWorks at="w" />);
  await screen.findByText(/^3 of 8 steps/);
  const kept = { types: ['application/x-cindertrack-step'], setData: () => {}, effectAllowed: '' };
  const drag = async (from: Element, onto: () => Element) => {
    fireEvent.dragStart(from, { dataTransfer: kept });
    await waitFor(() => expect(onto()).toBeTruthy());
    fireEvent(onto(), createEvent.dragOver(onto(), { dataTransfer: kept }));
    fireEvent.drop(onto(), { dataTransfer: kept });
  };
  const shelf = screen.getByRole('region', { name: /^Drag one/, hidden: true });
  await drag(within(shelf).getByText('Ask me').closest('button')!, () => screen.getAllByText('Put it here')[1]!.parentElement!);
  await waitFor(() => expect(kindsOf(now().steps)[1]).toBe('ask'));
  await drag(within(shelf).getByText('Explain the change').closest('button')!, () => container.querySelector('[data-takes]')!);
  await waitFor(() => expect(now().uses).toEqual(['lean', 'explain']));
});

test('what makes no sense is not kept and says why; a deleted one comes back', async () => {
  const user = userEvent.setup();
  const measure = newStep('measure', '');
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ ...risk, steps: [measure, risk.steps[2]!] }] } }));
  const sent = coreOf({ ...core, ...desk });
  render(<HowItWorks at="w" />);
  await user.click((await screen.findAllByRole('button', { name: /^Measure a number/ })).at(-1)!);
  const target = within(await screen.findByRole('dialog', { name: 'Measure a number' })).getByRole('textbox', { name: 'Target' });
  await user.clear(target);
  await user.type(target, 'fast{Enter}');
  expect((await screen.findByText(/^This is no target/)).getAttribute('role')).toBe('alert');
  expect(sent).toEqual([]);
  await user.click(screen.getByRole('button', { name: 'More' }));
  await user.click(await screen.findByRole('menuitem', { name: /^Delete By risk/ }));
  await waitFor(() => expect(core['/api/settings']().values.workflows).toEqual([]));
  await inReact(() => takeBack(lastNote()!, String));
  await waitFor(() => expect(core['/api/settings']().values.workflows.map(({ name }) => name)).toEqual(['By risk']));
});

test('two that are deleted one after the other come back one after the other', async () => {
  const user = userEvent.setup();
  const core = keepsSettings(settings({ values: { ...values, workflows: [risk, { ...copyOf(risk, 'Other'), id: 'o' }] } }));
  coreOf({ ...core, ...desk });
  const names = () => core['/api/settings']().values.workflows.map(({ name }) => name);
  const { rerender } = render(<HowItWorks at="w" />);
  const remove = async (name: string) => {
    await user.click(await screen.findByRole('button', { name: 'More' }));
    await user.click(await screen.findByRole('menuitem', { name: `Delete ${name} Where it is used, Frugal takes its place` }));
  };
  await remove('By risk');
  await waitFor(() => expect(names()).toEqual(['Other']));
  rerender(<HowItWorks at="o" />);
  await remove('Other');
  await waitFor(() => expect(names()).toEqual([]));
  await inReact(() => takeBack(lastNote()!, String));
  await waitFor(() => expect(names()).toEqual(['Other']));
  await inReact(() => takeBack(lastNote()!, String));
  await waitFor(() => expect(names()).toEqual(['Other', 'By risk']));
});
