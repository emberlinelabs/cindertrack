import { act as inReact, cleanup, createEvent, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import type { Agents, Preset } from '../../../protocol/services.ts';
import { WorkflowSchema, type Step, type Workflow } from '../../../protocol/workflows.ts';
import { go } from '../../frame/place.ts';
import { lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import type { GoalLine } from '../../../protocol/goals.ts';
import { goal, goalLine, proof, turn } from '../../goals/tests/help.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { ChatWorkflow } from '../chat-workflow.tsx';
import { HowItWorks } from '../how-it-works.tsx';
import { wayThrough } from '../../../protocol/way-through.ts';
import { draftOf } from '../../chat/draft.ts';
import { proofsFor, wayOf } from '../workflow-goal.tsx';
import { Laying } from '../workflow-page.tsx';
import { change, copyOf, fits, freeName, main, move, newStep, next, plannedWith, put, samples, take, trialsOf, use } from '../workflow-tree.ts';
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
  vi.restoreAllMocks();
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
const two = agentsOf(agent('a', 'Ay'), agent('b', 'Bee'));
const withPreset: Agents = { ...two, presets: [{ id: 'p', name: 'Review', slug: 'review', note: 'Reads again', adapter: 'a', model: 'a-big', effort: 'high', permission: 'ask', others: [{ adapter: 'b', model: null, effort: null, permission: 'ask' }] }] };
/** As on a desk: the steps have room beside each other. */
const withRoom = () => vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(1000);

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
  await user.click(await screen.findByRole('button', { name: /^Tries to break it.*Any agent/ }));
  const wants = await screen.findByRole('switch', { name: /^With pictures/ });
  expect((wants as HTMLInputElement).checked).toBe(false);
  await user.click(wants);
  await waitFor(() => expect(kept().pictures).toBe(true));
  expect(await screen.findByRole('button', { name: /^Tries to break it.*With pictures/ })).toBeTruthy();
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

test('a step is dragged onto the line between two others, and so is a preset, which is then who does it', async () => {
  const core = keepsSettings(settings({ values: { ...values, workflows: [risk] } }));
  coreOf({ ...core, ...desk, '/api/agents': withPreset });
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
  await drag(within(shelf).getByText('Ask me').closest('button')!, () => container.querySelectorAll('.put')[1]!.parentElement!);
  await waitFor(() => expect(kindsOf(now().steps)[1]).toBe('ask'));
  await drag((await within(shelf).findByText('@review')).closest('button')!, () => container.querySelectorAll('.put')[1]!.parentElement!);
  await waitFor(() => expect(now().steps[1]).toMatchObject({ kind: 'check', who: 'review' }));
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

test('with room the settings of what is pressed stand under the flow, and stay there while it is moved', async () => {
  withRoom();
  const user = userEvent.setup();
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ ...risk, uses: [], steps: [risk.steps[0]!, newStep('ask', 'Sure?'), risk.steps[2]!] }] } }));
  coreOf({ ...core, ...desk });
  const now = () => kindsOf(core['/api/settings']().values.workflows[0]!.steps);
  render(<HowItWorks at="w" />);
  expect(await screen.findByRole('region', { name: 'Agent works' })).toBeTruthy();
  await user.click(card(/^Ask me.*Sure/)[0]!);
  const set = screen.getByRole('region', { name: 'Ask me' });
  expect(screen.queryByRole('dialog')).toBeNull();
  await user.click(within(set).getByRole('button', { name: 'Earlier' }));
  await waitFor(() => expect(now()).toEqual(['ask', 'run', 'land']));
  expect(card(/^Ask me.*Sure/)[0]!.getAttribute('aria-pressed')).toBe('true');
  await user.click(within(screen.getByRole('region', { name: 'Ask me' })).getByRole('button', { name: 'Remove' }));
  await waitFor(() => expect(now()).toEqual(['run', 'land']));
  expect(document.activeElement).toBe(card(/^Agent works/)[0]);
  // What is added is what one goes on with.
  await user.click(within(screen.getByRole('region', { name: /^Drag one/, hidden: true })).getByText('Measure a number'));
  expect(await screen.findByRole('region', { name: 'Measure a number' })).toBeTruthy();
});

test('each card shows the thing itself: a command as code, the number to reach, who checks and how hard, a question with its answers', async () => {
  withRoom();
  const steps: Step[] = [
    { kind: 'run', id: 'r', command: 'npm run lint', fails: 'back', times: 2 },
    { kind: 'measure', id: 'm', command: 'npm run bench', target: '< 500 ms', fails: 'back', times: 3 },
    { kind: 'check', id: 'c', does: 'read', who: null, agents: [{ adapter: 'a', model: 'a-big', effort: 'high' }, { adapter: 'b', model: null, effort: null }], uses: ['lean'], fails: 'back', times: 3 },
    { kind: 'check', id: 'p', does: 'try', who: 'review', uses: [], pictures: true, fails: 'on', times: 3 },
    { kind: 'ask', id: 'q', question: 'Good?' }, { kind: 'land', id: 'l', how: 'pull-request' },
  ];
  coreOf({ ...keepsSettings(settings({ values: { ...values, workflows: [{ id: 'w', name: 'All', uses: [], agent: { adapter: 'a', model: 'a-big', effort: 'low' }, steps }] } })), ...desk, '/api/agents': withPreset });
  const { container } = render(<HowItWorks at="w" />);
  await screen.findAllByRole('button', { name: /^Tries to break it.*@review.*Ay Big, Bee.*With pictures.*goes on anyway/ });
  const of = (id: string) => within(container.querySelector<HTMLElement>(`[data-step="${id}"] .workflow-card`)!);
  expect(of('r').getByText('npm run lint').tagName).toBe('CODE');
  expect(of('r').getByText('2×')).toBeTruthy();
  expect(of('m').getByText('< 500 ms').className).toBe('workflow-number');
  expect(of('c').getAllByRole('img')).toHaveLength(2);
  expect([of('c').getByText('2 agents'), of('c').getByText('Ay Big, Bee')]).toHaveLength(2);
  expect(of('q').getByText('Not like this').closest('[aria-hidden]')).toBeTruthy();
  // Its effort is drawn as a step on the way up, and said in a word to whoever cannot see it.
  const effort = of('work').getByText('Low').parentElement!;
  expect([effort.querySelectorAll('i').length, effort.querySelectorAll('i[data-on]').length]).toEqual([2, 1]);
});

test('"Plan and delegate" is used only once whoever plans, writes and reviews each has a model of the person’s choice', async () => {
  const user = userEvent.setup();
  const core = keepsSettings();
  coreOf({ ...core, ...desk, '/api/agents': two });
  const now = () => core['/api/settings']().values;
  render(<HowItWorks at="set-up" />);
  const use = await screen.findByRole('button', { name: 'Use for all projects' });
  const choose = async (name: RegExp) => {
    await user.click(screen.getAllByRole('button', { name: /^(Plan|Build( \d)?|Reviews the change): Choose a model$/ })[0]!);
    // jsdom leaves those from before open.
    await user.click((await screen.findAllByRole('tab', { name: name.source.startsWith('^Ay') ? 'Ay' : 'Bee' })).at(-1)!);
    expect(screen.queryByRole('menuitemradio', { name: /^Default/ }), 'no model is no choice here').toBeNull();
    await user.click((await screen.findAllByRole('menuitemradio', { name })).at(-1)!);
    await user.keyboard('{Escape}');
  };
  expect(screen.getByText('2 models still to choose')).toBeTruthy();
  await choose(/^Ay Big/);
  await choose(/^Bee Small/);
  await user.click(screen.getByRole('button', { name: 'Add a model' }));
  await user.click(screen.getByRole('button', { name: 'Add a review' }));
  expect(document.activeElement, 'the keys go on where the review is set').toBe(screen.getByRole('button', { name: 'Reviews the change: Choose a model' }));
  expect(screen.getByText('2 models still to choose')).toBeTruthy();
  await user.click(use);
  expect(now().workflows).toEqual([]);
  await choose(/^Bee Big/);
  await user.click(screen.getByRole('button', { name: /Remove.*Reviews the change/ }));
  expect(screen.queryByText(/still to choose/)).toBeNull();
  await user.click(use);
  await waitFor(() => expect(now().workflow).toMatchObject({
    planned: true, name: 'Plan and delegate', agent: { adapter: 'a', model: 'a-big' }, builders: [{ adapter: 'b', model: 'b-small' }, { adapter: 'b', model: 'b-big' }],
  }));
  expect(now().workflow!.steps.map(({ kind }) => kind)).toEqual(['run', 'land']);
  expect(WorkflowSchema.safeParse(now().workflow).success).toBe(true);
  const row = await screen.findByRole('radio', { name: /^Plan and delegate.*Plan: Ay Big.*Build: Bee Small, Bee Big/ });
  expect((row as HTMLInputElement).checked).toBe(true);
});

test('each who builds has a card of its own, up to five, and the keys go on where one was added or taken away', async () => {
  const user = userEvent.setup();
  coreOf({ ...keepsSettings(), ...desk, '/api/agents': two });
  render(<HowItWorks at="set-up" />);
  const add = () => screen.queryByRole('button', { name: 'Add a model' });
  await screen.findByRole('button', { name: 'Build: Choose a model' });
  for (let count = 2; count <= 5; count++) {
    await user.click(add()!);
    expect(document.activeElement).toBe(screen.getByRole('button', { name: `Build ${count}: Choose a model` }));
  }
  expect(add(), 'five are the most').toBeNull();
  await user.click(screen.getByRole('button', { name: /Remove.*Build 5/ }));
  expect(document.activeElement).toBe(add());
});

test('Cancel leaves the setup of "Plan and delegate" with nothing changed', async () => {
  const sent = coreOf({ ...keepsSettings(), ...desk, '/api/agents': two });
  const { rerender } = render(<HowItWorks at="set-up" />);
  await userEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
  expect(location.pathname).toBe('/settings/work');
  rerender(<HowItWorks />);
  expect(await screen.findByRole('radio', { name: /^Plan and delegate/ })).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  expect(sent).toEqual([]);
});

test('a press on "Plan and delegate" before its models are chosen changes nothing, and asks for them', async () => {
  const sent = coreOf({ ...keepsSettings(), ...desk, '/api/agents': two });
  render(<HowItWorks />);
  await userEvent.click(await screen.findByRole('radio', { name: /^Plan and delegate/ }));
  expect(location.pathname).toBe('/settings/work%3Aset-up');
  expect(sent).toEqual([]);
});

test('where others write the code they can be changed later, but each keeps a model and one of them stays', async () => {
  withRoom();
  const user = userEvent.setup();
  const big = { adapter: 'a', model: 'a-big', effort: null };
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ id: 'w', name: 'Mine', ...plannedWith(big, [big], big) }] } }));
  coreOf({ ...core, ...desk, '/api/agents': two });
  const builders = () => core['/api/settings']().values.workflows[0]!.builders;
  render(<HowItWorks at="w" />);
  await user.click(await screen.findByRole('button', { name: /^Build/ }));
  const set = () => within(screen.getByRole('region', { name: 'Build' }));
  expect(set().queryByRole('button', { name: /^Remove/ })).toBeNull();
  await user.click(set().getByRole('button', { name: 'Add a model' }));
  await user.click(set().getByRole('button', { name: 'Add a model' }));
  expect(builders(), 'nothing is kept without a model').toEqual([big]);
  await user.click(set().getByRole('button', { name: 'Build 3: Choose a model' }));
  await user.click(await screen.findByRole('tab', { name: 'Bee' }));
  await user.click(await screen.findByRole('menuitemradio', { name: /^Bee Small/ }));
  await waitFor(() => expect(builders()).toEqual([big, { adapter: 'b', model: 'b-small', effort: null }]));
  expect(set().getByRole('button', { name: /^Build 3: .*Bee Small/ }), 'a line stays in its place').toBeTruthy();
  await user.click(set().getByRole('button', { name: /Remove.*Build 2/ }));
  expect(document.activeElement).toBe(set().getByRole('button', { name: 'Add a model' }));
  await user.click(set().getByRole('button', { name: /Remove.*Build 2/ }));
  await waitFor(() => expect(builders()).toEqual([big]));
  await user.click(set().getByRole('button', { name: 'Add a model' }));
  expect(set().queryByRole('button', { name: /Remove.*Build 1/ }), 'somebody has to write the code').toBeNull();
  expect(copyOf({ ...core['/api/settings']().values.workflows[0]!, planned: true }, 'Other').planned, 'a copy is one of their own').toBeUndefined();
});

test('at a step the person chooses agents, each with its model, and may keep them as a preset; whoever works has one of its own too', async () => {
  withRoom();
  const user = userEvent.setup();
  const core = keepsSettings(settings({ values: { ...values, workflows: [{ ...risk, steps: [newStep('check', ''), risk.steps[2]!] }] } }));
  let agents: Agents = two;
  coreOf({ ...core, ...desk, '/api/agents': () => agents, 'POST /api/agents/presets': (wish: Preset) => (agents = { ...agents, presets: [{ ...wish, note: '', id: 'p', slug: 'both' }] }) });
  const now = () => core['/api/settings']().values.workflows[0]!;
  render(<HowItWorks at="w" />);
  await user.click((await screen.findAllByRole('button', { name: /^Reviews the change/ }))[0]!);
  const set = () => within(screen.getByRole('region', { name: 'Another agent' }));
  await user.click(set().getByRole('radio', { name: 'Choose' }));
  await waitFor(() => expect(now().steps[0]).toMatchObject({ who: null, agents: [{ adapter: 'a', model: null, effort: null }] }));
  await user.click(set().getByRole('button', { name: 'Add an agent' }));
  await user.click((await set().findAllByRole('button', { name: /^Model/ }))[1]!);
  await user.click(await screen.findByRole('menuitemradio', { name: /^Bee Small/ }));
  await user.keyboard('{Escape}');
  await waitFor(() => expect((now().steps[0] as { agents: unknown }).agents).toEqual([{ adapter: 'a', model: null, effort: null }, { adapter: 'b', model: 'b-small', effort: null }]));
  expect(screen.getByRole('button', { name: /^Reviews the change.*Ay.*Bee Small/ })).toBeTruthy();
  expect(set().getByText('Each of them has to show it')).toBeTruthy();
  await user.click(set().getByRole('button', { name: 'Save as preset…' }));
  await user.type(set().getByRole('textbox', { name: 'Name' }), 'Both{Enter}');
  await waitFor(() => expect(now().steps[0]).toMatchObject({ who: 'both' }));
  expect((now().steps[0] as { agents?: unknown }).agents).toBeUndefined();
  expect(agents.presets[0]).toMatchObject({ name: 'Both', adapter: 'a', others: [{ adapter: 'b', model: 'b-small' }] });
  await user.click(card(/^Agent works.*As in the chat/)[0]!);
  await user.click(within(screen.getByRole('region', { name: 'Agent works' })).getByRole('radio', { name: 'Choose' }));
  await waitFor(() => expect(now().agent).toEqual({ adapter: 'a', model: null, effort: null }));
  await user.click(within(screen.getByRole('region', { name: 'Agent works' })).getByRole('radio', { name: 'As in the chat' }));
  await waitFor(() => expect(now().agent).toBeUndefined());
});

const seenGoal = () => goal('g', { state: 'working', files: [{ path: 'src/board.ts', added: 300, removed: 0 }], turns: [turn('c')], proofs: [
  proof('tests', { id: 'p1', at: 1, ok: false, text: '' }), proof('tests', { id: 'p2', at: 2, ok: false, text: '' }), proof('tests', { id: 'p3', at: 3, text: '12 passed' }),
  proof('read', { id: 'p4', at: 4, ok: false, found: 1, fixed: 0 }), proof('tests', { id: 'p5', at: 5, command: 'npm run lint' }),
] });

test('with a goal on it the way is the one this goal takes, and each step says what came of it', async () => {
  withRoom();
  coreOf({ ...desk, '/api/agents': two });
  const its: Workflow = { id: 'w', name: 'Mine', ...samples.balanced() };
  const { container } = render(<Laying its={its} goal={seenGoal()} keep={async () => true} />);
  expect((await screen.findByRole('radio', { name: 'This goal' }) as HTMLInputElement).checked, 'it is looked at first').toBe(true);
  const [run, fork] = its.steps as [Step, Extract<Step, { kind: 'branch' }>];
  const of = (id: string) => container.querySelector<HTMLElement>(`[data-step="${id}"]`)!;
  expect(of(fork.cases[0]!.steps[0]!.id).dataset.on, 'a large change is looked at by another agent').toBe('true');
  expect(within(of(fork.cases[0]!.steps[0]!.id)).getByText(/^Not met/)).toBeTruthy();
  await userEvent.click(within(of(run.id)).getByRole('button', { name: /^Run a command.*Proven/ }));
  expect(within(screen.getByRole('list', { name: 'This goal' })).getAllByRole('listitem').map((one) => one.querySelector('[role="img"]')!.getAttribute('aria-label'))).toEqual(['Not met', 'Not met', 'Proven', 'Proven']);
  // A mere trial says nothing of it.
  await userEvent.click(screen.getByRole('radio', { name: 'Small change' }));
  expect(screen.queryByText(/^Proven/)).toBeNull();
  expect(of(fork.cases[0]!.steps[0]!.id).dataset.on).toBeUndefined();
});

test('a command that a step names is no proof for the step with the tests of the project', () => {
  const steps: Step[] = [{ kind: 'run', id: 'own', command: null, fails: 'back', times: 3 }, { kind: 'run', id: 'lint', command: 'npm run lint', fails: 'back', times: 3 }, newStep('land', '')];
  const ids = (at: number) => proofsFor(seenGoal(),steps[at]!, steps).map(({ id }) => id);
  expect([ids(0), ids(1), ids(2)]).toEqual([['p1', 'p2', 'p3'], ['p5'], []]);
  expect(wayOf(goal('g', { state: 'done', files: [] }), { steps }), 'its files are gone, and nobody can say which way it took').toBeNull();
});

test('a goal goes the way the core says it goes, also where a command decided it and its files are gone', () => {
  const check = (id: string): Step => ({ kind: 'check', id, does: 'read', who: null, uses: [], fails: 'back', times: 3 });
  const steps: Step[] = [{ kind: 'branch', id: 'b', cases: [
    { id: 'quick', when: { kind: 'command', command: './is-quick' }, steps: [check('one')] }, { id: 'large', when: { kind: 'large', lines: 1, files: 1 }, steps: [check('two')] }, { id: 'else', when: null, steps: [] },
  ] }, { kind: 'land', id: 'l', how: null }];
  const on = (...shown: [string, 'check' | 'land' | 'decide'][]) => wayOf(goal('g', { state: 'done', files: [], workflow: { name: 'W', steps: shown.map(([id, kind]) => ({ id, kind, state: 'done' })) } }), { steps });
  expect(on(['two', 'check'], ['l', 'land'])).toMatchObject({ cases: ['large'], checks: [{ id: 'two' }], lands: { id: 'l' } });
  expect(on(['l', 'land'])).toMatchObject({ cases: ['else'], checks: [], lands: { id: 'l' } });
  expect(on(['quick', 'decide'])).toMatchObject({ cases: [], decides: { id: 'quick', command: './is-quick' }, lands: null });
  expect(on(['another', 'check']), 'this is another workflow than the one it has').toBeNull();
});

test('a result stands only at a step on the way, and where one of several agents said no it is not met', async () => {
  withRoom();
  coreOf({ ...desk, '/api/agents': two });
  const its: Workflow = { ...risk, steps: [risk.steps[0]!, fork, risk.steps[2]!] };
  const { container, rerender } = render(<Laying its={its} goal={seenGoal()} keep={async () => true} />);
  await screen.findByRole('radio', { name: 'This goal' });
  const seen = (id: string) => container.querySelector(`[data-step="${id}"] .workflow-seen`)?.textContent;
  expect(seen(fork.cases[1]!.steps[0]!.id)).toMatch(/Not met.*Failed 1×/);
  expect(seen(fork.cases[0]!.steps[0]!.id), 'nobody went there').toBeUndefined();

  const team: Workflow = { id: 't', name: 'Team', uses: [], steps: [{ kind: 'check', id: 'c', does: 'read', who: null, agents: [{ adapter: 'a', model: null, effort: null }, { adapter: 'b', model: null, effort: null }], uses: [], fails: 'back', times: 3 }, { kind: 'land', id: 'l', how: null }] };
  rerender(<Laying its={team} goal={goal('g', {
    turns: [turn('x', { role: 'reader', adapter: 'a' }), turn('y', { role: 'reader', adapter: 'b' })], proofs: [proof('read', { chatId: 'x', ok: false, at: 1 }), proof('read', { chatId: 'y', at: 2 }), proof('read', { chatId: 'z', ok: false, at: 3 })],
    workflow: { name: 'Team', steps: [{ id: 'c', kind: 'check', state: 'failed' }, { id: 'l', kind: 'land', state: 'open' }] },
  })} keep={async () => true} />);
  expect(seen('c'), 'and one who was not asked for it does not count').toMatch(/Not met.*Failed 1×/);
});

test('a goal that appears while the workflow of its chat is open takes nothing of what is open away', async () => {
  withRoom();
  const line = chatLine('c', { projectId: 'p' });
  const says = (goals: GoalLine[]) => inReact(() => FakeSocket.last.says({ type: 'lists', whole: true, projects: [], chats: [line], goals, gone: [] }));
  says([]);
  const its = { id: 'w', name: 'Mine', uses: [], steps: [{ kind: 'run', id: 'a', command: 'npm test', fails: 'back', times: 3 }, { kind: 'land', id: 'z', how: null }] } satisfies Workflow;
  coreOf({ '/api/settings?project=p': settings(), '/api/chats/c/workflow': { level: 'balanced', workflow: its }, '/api/goals/g': goal('g', { files: [] }), ...desk, '/api/agents': two });
  render(<ChatWorkflow of="c" />);
  await userEvent.click(await screen.findByRole('button', { name: /^Run a command/, pressed: false }));
  const field = within(screen.getByRole('region', { name: 'Run a command' })).getByRole('textbox');
  await userEvent.type(field, ' --all');
  says([goalLine('g')]);
  await screen.findByRole('radio', { name: 'This goal' });
  expect((field as HTMLInputElement).value).toBe('npm test --all');
  expect(field.isConnected).toBe(true);
});

test('with room "Plan and delegate" lies in a row, and a model used lately goes to the next that wants one', async () => {
  withRoom();
  const user = userEvent.setup();
  coreOf({ ...keepsSettings(), ...desk, '/api/agents': two });
  inReact(() => FakeSocket.last.says({ type: 'lists', whole: true, projects: [], chats: [chatLine('c', { adapter: 'b', options: { ...chatLine('c').options, model: 'b-big' } })], goals: [], gone: [] }));
  render(<HowItWorks at="set-up" />);
  const lately = () => screen.queryByRole('region', { name: /Used lately$/ });
  await waitFor(() => expect(lately()?.getAttribute('aria-label')).toBe('Plan: Used lately'));
  await user.click(screen.getByRole('button', { name: 'Add a model' }));
  for (const next of ['Build 1: Used lately', 'Build 2: Used lately']) {
    await user.click(within(lately()!).getByRole('button', { name: /Bee Big/ }));
    expect(lately()!.getAttribute('aria-label')).toBe(next);
  }
  await user.click(within(lately()!).getByRole('button', { name: /Bee Big/ }));
  expect(lately(), 'nobody wants one any more').toBeNull();
  expect(document.activeElement, 'the keys go on where it is used').toBe(screen.getByRole('button', { name: 'Use for all projects' }));
  expect(screen.queryByText(/still to choose/)).toBeNull();
});

test('the workflow of a chat is laid apart from those in the settings, and holds only once it is pressed', async () => {
  withRoom();
  const user = userEvent.setup();
  const mine = { id: 'w', name: 'Mine', uses: [], steps: [{ kind: 'run', id: 'a', command: 'npm test', fails: 'back', times: 3 }, { kind: 'land', id: 'z', how: null }] } satisfies Workflow;
  const sent = coreOf({ '/api/settings?project=p': settings({ values: { ...values, workflow: mine, workflows: [mine] } }), ...desk, '/api/agents': two });
  render(<ChatWorkflow of="new:p" />);
  const use = await screen.findByRole('button', { name: 'Use for this chat' });
  expect(use.getAttribute('aria-disabled') ?? (use as HTMLButtonElement).disabled).toBeTruthy();
  await user.click(screen.getByRole('button', { name: 'Workflow: Mine' }));
  await user.click((await screen.findAllByRole('menuitemradio', { name: /^Thorough/ })).at(-1)!);
  expect(draftOf('new:p').workflow, 'nothing before the press').toBeUndefined();
  await user.click(use);
  await waitFor(() => expect(draftOf('new:p').level, 'as it is drawn it is the level itself').toBe('thorough'));
  expect(screen.getByRole('dialog', { hidden: true }).hasAttribute('open'), 'it closes, and the chat stands there').toBe(false);

  cleanup();
  const again = render(<ChatWorkflow of="new:p" />);
  await user.click(await screen.findByRole('button', { name: 'Workflow: Thorough' }));
  await user.click((await screen.findAllByRole('menuitemradio', { name: /^Mine/ })).at(-1)!);
  await user.click(await screen.findByRole('button', { name: /^Run a command/, pressed: false }));
  await user.click(screen.getByRole('button', { name: 'Remove' }));
  // It is closed and opened again: what was laid is still there.
  again.unmount();
  render(<ChatWorkflow of="new:p" />);
  await user.click(await screen.findByRole('button', { name: 'Use for this chat' }));
  await waitFor(() => expect(draftOf('new:p')).toMatchObject({ level: undefined, workflow: { name: 'Mine', steps: [{ kind: 'land' }] } }));
  expect((draftOf('new:p').workflow as Workflow).id, 'it is another than the one in the settings').not.toBe('w');
  expect(localStorage.getItem('cindertrack.draft.new:p'), 'a reload keeps it, also without a word written').toContain('Mine');
  expect(sent, 'the settings stay as they are').toEqual([]);
});
