import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import type { RoundRun, Schedule } from '../../../protocol/rounds.ts';
import { placeNow } from '../../frame/place.ts';
import { go } from '../../frame/place.ts';
import { goal, goalLine } from '../../goals/tests/help.ts';
import { world } from '../../goals/tests/world.tsx';
import { forgetAnswers } from '../../live/answers.ts';
import { FakeSocket, chatLine } from '../../live/tests/help.ts';
import { agent, settings } from '../../settings/tests/help.ts';
import { act as inReact } from '@testing-library/react';
import { GoalRounds } from '../goal-rounds.tsx';
import { Schedules } from '../schedules.tsx';
import { useNewSchedule } from '../draft.ts';
import { zoneHere } from '../when.ts';

const page = world();
const hour = 3_600_000;
const run = (id: string, how: RoundRun['how'], more: Partial<RoundRun> = {}): RoundRun => ({
  id, why: 'time', dueAt: Date.now() - 5 * hour, beganAt: null, endedAt: Date.now() - 4 * hour, state: how ? 'over' : 'running', how, note: null, isAsking: false, chatId: null, goalId: null, goalRound: null, refused: 0,
  changed: null, files: null, found: null, used: { share: null, tokens: 0 }, again: false, ...more,
});
const one = (id: string, more: Partial<Schedule> = {}): Schedule => ({
  id, projectId: 'p', name: `Job ${id}`, prompt: 'Measure again', adapter: 'claude', options: null, begins: { kind: 'clock', cron: '0 7 * * *' }, zone: zoneHere(), opens: { kind: 'new' }, ownFolder: false, quiet: false, checkFirst: null,
  lateMinutes: null, cap: null, until: { kind: 'off' }, isOn: true, paused: null, isOver: false, next: [Date.now() + 26 * hour], running: null, last: null, runs: 0, used: { share: null, tokens: 0 }, trouble: null, refusedCalls: [], proposal: null,
  createdAt: 1, changedAt: 1, ...more,
});
const sent: { method: string; where: string; body: any }[] = [];
/** The core as far as schedules go: `refuse` is what it says to the next `POST`. */
let refuse: { code: string; text: string } | null = null;
function core(schedules: Schedule[], runs: RoundRun[] = []): void {
  sent.length = 0;
  refuse = null;
  page.core([], { '/api/agents?project=p': { agents: [agent('claude', 'Claude')], first: 'claude' } });
  const others = fetch;
  vi.stubGlobal('fetch', async (where: string, how: RequestInit = {}) => {
    if (!where.startsWith('/api/rounds')) return others(where, how);
    if (!how.method || how.method === 'GET') return Response.json(where.endsWith('/runs') ? { runs } : { schedules });
    if (where === '/api/rounds/times') return Response.json({ next: [Date.now() + 24 * hour] });
    sent.push({ method: how.method, where, body: how.body ? JSON.parse(String(how.body)) : null });
    return refuse ? Response.json({ error: refuse }, { status: 400 }) : Response.json({ schedule: schedules[0] ?? one('made') });
  });
}
const show = (element: React.ReactElement) => {
  render(element);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }], chats: [chatLine('c')], goals: [goalLine('ring', { title: 'Fire ring' })], gone: [] }));
};
const button = (name: string | RegExp) => screen.findByRole('button', { name });
beforeEach(forgetAnswers);

test('what waits for the person stands first with its question, then what comes next, then what is off', async () => {
  core([one('next'), one('ask', { isOn: false, paused: { why: 'no-change', at: 1 } }), one('off', { isOn: false, next: [] }), one('bad', { last: run('r', 'failed') })]);
  show(<Schedules />);
  await screen.findByText('Job next');
  expect(screen.getAllByRole('heading', { level: 2 }).map((head) => head.textContent)).toEqual(['Awaiting decision 1', 'On 2', 'Off 1']);
  expect(within(screen.getByRole('region', { name: 'Awaiting decision' })).getByText('Two rounds in a row changed nothing. Go on?')).toBeTruthy();
  expect(screen.getByText(/^(tomorrow|Sun|Mon|Tue|Wed|Thu|Fri|Sat) /, { selector: 'section[data-group="on"] .row:nth-of-type(1) time' })).toBeTruthy();
  expect(screen.getByText('last time failed')).toBeTruthy();
});

test('nothing yet says what a schedule is and offers the first', async () => {
  core([]);
  show(<Schedules />);
  await screen.findByText(/No schedules yet/);
  await userEvent.click(await button('New schedule'));
  expect(placeNow()).toEqual({ view: 'schedules', id: 'new' });
});

test('one schedule: a failed run says why, what now, and can run again; quiet ones stand as one line', async () => {
  core([one('a')], [run('1', 'failed', { note: 'npm: not found', again: true, chatId: 'c' }), run('2', 'quiet'), run('3', 'no-need'), run('4', 'missed')]);
  show(<Schedules id="a" />);
  await screen.findByText('npm: not found');
  expect(screen.getByText('The schedule stays on and runs next time as usual.')).toBeTruthy();
  expect(screen.getByText(/The computer was off or asleep then/)).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open chat' }).getAttribute('href')).toBe('/chat/c');
  await userEvent.click(await button(/2 times with nothing to report/));
  expect(screen.getByText('nothing to do')).toBeTruthy();
  await userEvent.click(await button('Run again'));
  expect(sent).toEqual([{ method: 'POST', where: '/api/rounds/a/run', body: {} }]);
  refuse = { code: 'busy', text: 'The last run is still at work.' };
  await userEvent.click(await button('Run it now'));
  expect((await screen.findByRole('alert')).textContent).toContain('The last run is still at work');
});

test('where the agent asks first, form and page say what comes of it when nobody answers; where it does not, neither does', async () => {
  const says = /nobody answers within an hour, that is refused/;
  const options = { model: null, effort: null, fast: false };
  for (const [permission, count] of [['ask', 1], ['edits', 1], ['free', 0]] as const) {
    forgetAnswers();
    core([one('a', { options: { ...options, permission } })]);
    const drawn = render(<Schedules id="a" />);
    inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }], chats: [], goals: [], gone: [] }));
    await screen.findByRole('heading', { name: 'Job a' });
    expect(screen.queryAllByText(says), `page, ${permission}`).toHaveLength(count);
    inReact(() => go({ view: 'schedules', id: 'a', change: true }));
    drawn.rerender(<Schedules id="a" change />);
    await button('Save');
    expect(screen.queryAllByText(says), `form, ${permission}`).toHaveLength(count);
    drawn.unmount();
  }
});

test('two rounds without a change ask; going on switches it on again', async () => {
  core([one('a', { isOn: false, paused: { why: 'no-change', at: 1 } })]);
  show(<Schedules id="a" />);
  await userEvent.click(await button('Go on'));
  expect(sent).toEqual([{ method: 'POST', where: '/api/rounds/a/switch', body: { isOn: true } }]);
});

test('what an agent proposes does nothing until the person agrees, and cannot be run or switched on', async () => {
  core([one('a', { isOn: false, proposal: { chatId: 'c', at: 1, change: null } })]);
  show(<Schedules id="a" />);
  await screen.findByText(/An agent proposes this schedule/);
  expect(screen.queryByRole('button', { name: 'Run it now' })).toBe(null);
  expect(screen.queryByRole('switch')).toBe(null);
  await userEvent.click(await button('Agree'));
  expect(sent[0]).toEqual({ method: 'POST', where: '/api/rounds/a/proposal', body: { agreed: true, at: 1 } });
});

test('deleting asks first', async () => {
  core([one('a')]);
  show(<Schedules id="a" />);
  await userEvent.click(await button('More'));
  await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete schedule…' }));
  expect(sent).toEqual([]);
  await userEvent.click(within(screen.getByRole('dialog', { name: 'Delete “Job a”?' })).getByRole('button', { name: 'Delete schedule' }));
  expect(sent).toEqual([{ method: 'DELETE', where: '/api/rounds/a', body: null }]);
});

test('making one: what is missing is said, a refusal keeps what was written, and it begins switched on', async () => {
  core([]);
  go({ view: 'schedules', id: 'new' });
  show(<Schedules id="new" />);
  await userEvent.click(await button('Save and switch on'));
  expect(screen.getAllByRole('alert').map((one) => one.textContent)).toEqual(['Give the schedule a name', 'Write what is to be done']);
  expect(sent).toEqual([]);
  await userEvent.type(screen.getByRole('textbox', { name: 'Name' }), 'Measure every morning');
  await userEvent.type(screen.getByRole('textbox', { name: 'Prompt' }), 'Measure the home page again');
  refuse = { code: 'too-often', text: 'There has to be an hour between two times.' };
  await userEvent.click(await button('Save and switch on'));
  expect((await screen.findByRole('alert')).textContent).toContain('There has to be an hour between two times');
  refuse = null;
  await userEvent.click(await button('Save and switch on'));
  await waitFor(() => expect(placeNow()).toEqual({ view: 'schedules', id: 'made' }));
  expect(sent.at(-1)!.body).toMatchObject({ name: 'Measure every morning', prompt: 'Measure the home page again', projectId: 'p', adapter: 'claude', options: null, begins: { kind: 'clock', cron: '0 9 * * 1-5' }, zone: zoneHere(), opens: { kind: 'new' }, isOn: true });
});

test('both ways to save, pressed one after the other, make one schedule', async () => {
  core([]);
  show(<Schedules id="new" />);
  await userEvent.type(await screen.findByRole('textbox', { name: 'Name' }), 'Measure');
  await userEvent.type(screen.getByRole('textbox', { name: 'Prompt' }), 'Measure again');
  const [on, off] = [await button('Save and switch on'), await button('Save, leave it off')];
  on.click();
  off.click();
  await waitFor(() => expect(placeNow()).toEqual({ view: 'schedules', id: 'made' }));
  expect(sent.map(({ body }) => body.isOn)).toEqual([true]);
});

test('the form says whether the computer will be awake then, and its switch is that of the whole computer', async () => {
  core([]);
  const others = fetch;
  let setting = 'working';
  const set: unknown[] = [];
  vi.stubGlobal('fetch', async (where: string, how: RequestInit = {}) => {
    if (where === '/api/awake') return Response.json({ setting, state: 'free', by: { chats: [], rings: 0, runs: [] } });
    if (where === '/api/settings' && how.method === 'POST') {
      set.push(JSON.parse(String(how.body)));
      setting = 'always';
      return Response.json({ ...settings(), moved: null });
    }
    if (where === '/api/settings') return Response.json(settings());
    return others(where, how);
  });
  show(<Schedules id="new" />);
  const awake = await screen.findByRole('switch', { name: /^Always keep the computer awake/ });
  expect(screen.getByText(/When no agent works the computer may fall asleep/)).toBeTruthy();
  await userEvent.click(awake);
  await waitFor(() => expect(set).toEqual([{ set: { keepAwake: 'always' } }]));
  inReact(() => void FakeSocket.last.says({ type: 'changed', topics: ['awake'] }));
  expect(await screen.findByText(/It runs at its time/)).toBeTruthy();
});

test('changing the name alone keeps the time and the zone it was made in', async () => {
  core([one('a', { zone: 'Pacific/Kiritimati' })]);
  show(<Schedules id="a" change />);
  const name = await screen.findByRole('textbox', { name: 'Name' });
  await userEvent.clear(name);
  await userEvent.type(name, 'Another name');
  await userEvent.click(await button('Save'));
  expect(sent[0]).toMatchObject({ where: '/api/rounds/a', body: { name: 'Another name', zone: 'Pacific/Kiritimati', begins: { cron: '0 7 * * *' } } });
  expect(sent[0]!.body).not.toHaveProperty('isOn');
});

const fromExample = async (name: string) => {
  await userEvent.click(await button(/Begin from an example/));
  await userEvent.click(await screen.findByRole('menuitem', { name }));
};
test('an example brings its beginning and its check, both in sight, nothing of the one before, and is saved switched off', async () => {
  core([]);
  show(<Schedules id="new" />);
  await fromExample('Does it do what the commits say');
  expect((screen.getByRole('textbox', { name: 'Check first' }) as HTMLInputElement).value).toContain('git log');
  expect(screen.queryByRole('button', { name: 'Save and switch on' })).toBe(null);
  await fromExample('Look into an alarm');
  await userEvent.click(await button('Save'));
  expect(sent[0]!.body).toMatchObject({ name: 'Look into an alarm', begins: { kind: 'call' }, checkFirst: null, ownFolder: true, isOn: false });
});

test('the example that goes towards a measure asks for the goal, and is there only where one is', async () => {
  core([]);
  show(<Schedules id="new" />);
  await fromExample('A step closer every night');
  await userEvent.click(await button('Save'));
  expect(sent).toEqual([]);
  await userEvent.click(await button('Choose a goal'));
  await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Fire ring' }));
  await userEvent.click(await button('Save'));
  expect(sent[0]!.body).toMatchObject({ opens: { kind: 'goal', goalId: 'ring' }, until: { kind: 'measure' }, isOn: false });
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects: [{ id: 'p', name: 'cindertrack', path: '/p', missing: false }], chats: [], goals: [], gone: [] }));
  await userEvent.click(await button(/Begin from an example/));
  expect((await screen.findAllByRole('menuitem')).map((item) => item.textContent)).not.toContain('A step closer every night');
});

test('a goal gives itself to a new schedule; without words it is asked for again as it was', async () => {
  core([]);
  const Begin = () => { const begin = useNewSchedule(); return <button onClick={() => begin({ projectId: 'p', adapter: 'claude', name: 'Fire ring', opens: { kind: 'goal', goalId: 'ring', sameChat: false } })}>every week</button>; };
  show(<><Begin /><Schedules id="new" /></>);
  await userEvent.click(await button('every week'));
  expect(await button(/Fire ring/)).toBeTruthy();
  await userEvent.click(await button('Save and switch on'));
  expect(sent[0]!.body).toMatchObject({ prompt: '', opens: { kind: 'goal', goalId: 'ring', sameChat: false }, isOn: true });
});

test('in the goal: rounds that cannot be read are not passed over in silence', async () => {
  core([one('w', { opens: { kind: 'goal', goalId: 'ring', sameChat: false } })]);
  const works = fetch;
  let broken = '/api/rounds';
  vi.stubGlobal('fetch', async (where: string, how?: RequestInit) => (where === broken ? Response.json({ error: { code: 'failed', text: 'It broke' } }, { status: 500 }) : works(where, how)));
  show(<GoalRounds goal={goal('ring')} />);
  expect((await screen.findByRole('alert')).textContent).toContain('It broke');
  broken = '/api/rounds/w/runs';
  await userEvent.click(await button('Try again'));
  expect(await screen.findByRole('heading', { name: 'Rounds' })).toBeTruthy();
  expect((await screen.findByRole('alert')).textContent).toContain('It broke');
});

test('in the goal: when, the cap of each round, and what each round changed', async () => {
  const opens = { kind: 'goal' as const, goalId: 'ring', sameChat: false };
  core([one('w', { opens, cap: 0.02 }), one('other')], [run('2', 'done', { goalRound: 2, changed: false, used: { share: 0.004, tokens: 0 } }), run('1', 'done', { goalRound: 1, changed: true, found: 'Down to 14.9 ms', files: { count: 6, list: [{ path: 'src/ring.tsx', added: 4, removed: 1 }] } })]);
  show(<GoalRounds goal={goal('ring')} />);
  const items = await screen.findAllByRole('listitem');
  expect(items.map((item) => item.textContent)).toEqual([expect.stringMatching(/Round 2.*changed nothing.*0\.4%/), expect.stringMatching(/Round 1.*changed something.*Down to 14\.9 ms.*ring\.tsx.*and 5 more files/)]);
  expect(screen.getByText('Each round stops at 2% of the week')).toBeTruthy();
});
