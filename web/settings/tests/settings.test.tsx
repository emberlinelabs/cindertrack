import { act as inReact, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import { answersChanged, forgetAnswers } from '../../live/answers.ts';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { go, takeLinks, usePlace } from '../../frame/place.ts';
import { dropAll, lastNote, takeBack } from '../../list/way-back.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { chatLine, FakeSocket, openFake } from '../../live/tests/help.ts';
import type { SettingsWish, SettingValues } from '../../../protocol/services.ts';
import { setLanguage } from '../../words/words.ts';
import { shortName } from '../agents.tsx';
import { Settings } from '../settings.tsx';
import { agent, agentsOf, coreOf, keepsSettings, settings, unfold, values } from './help.ts';

const claude = agent('claude', 'Claude');
const codex = agent('codex', 'Codex', { signedIn: false, toDo: { command: 'codex login' } });
const grok = agent('grok', 'Grok', { installed: false, toDo: { address: 'https://x.ai' } });

const nothingSet = { names: [], args: null, files: [], living: 0 };

function Shown() {
  const place = usePlace();
  return <Settings page={place.view === 'settings' ? place.page : undefined} />;
}
function open(page: string, core: Record<string, unknown> = {}, projects = [{ id: 'p', name: 'cindertrack', path: '/work', missing: false }]) {
  const sent = coreOf({ '/api/agents': agentsOf(claude, codex, grok), ...keepsSettings(), ...core });
  go({ view: 'settings', page });
  render(<Shown />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects, chats: [], goals: [], gone: [] }));
  return sent;
}
beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  endLinks = takeLinks();
});
let endLinks = () => {};
afterEach(() => {
  endLinks();
  closeLive();
  dropAll();
  vi.unstubAllGlobals();
  document.documentElement.removeAttribute('data-layout');
});
const press = async (name: string | RegExp, role = 'button') => userEvent.click(await screen.findByRole(role, { name }));
const part = async (name: string) => within((await screen.findByRole('heading', { name })).closest('section')!);
const row = async (name: string) => within((await screen.findByText(name)).closest<HTMLElement>('.leaf-line')!);
const choices = () => screen.getAllByRole('menuitemradio').map((item) => item.textContent);

test('a summary can be written ahead where an agent can do it, and the row names only that one', async () => {
  const sent = open('chat');
  const ahead = await screen.findByRole('switch', { name: /^Write the summary before the context is full/ });
  expect(ahead.closest('.leaf-switch')!.textContent).toMatch(/Claude writes it in the background/);
  await userEvent.click(ahead);
  expect(sent).toEqual([{ method: 'POST', where: '/api/settings', body: { set: { notesAhead: true } } }]);
  cleanup();
  forgetAnswers();
  open('chat', { '/api/agents': agentsOf(codex) });
  await screen.findByRole('switch', { name: /^Show what an agent thinks/ });
  expect(screen.queryByRole('switch', { name: /^Write the summary/ })).toBeNull();
});

test('a level is chosen', async () => {
  const sent = open('work', keepsSettings());
  expect(await screen.findByText('Changes take effect from new chats on')).toBeTruthy();
  expect(screen.getAllByRole('radio').slice(0, 4).map((radio) => radio.closest('label')!.textContent)).toEqual([
    'Nothing addedThe agent as it comes; CinderTrack adds no goals, skills or reminders',
    'FrugalOne agent works and runs the project\'s tests, if it has any; no others are called',
    'BalancedAnother agent reviews changes over 200 lines or 5 files, and any to sign-in, migrations or CI', 'ThoroughAnother agent reviews, then tries to break it',
  ]);
  await press(/^Thorough/, 'radio');
  expect(sent).toEqual([{ method: 'POST', where: '/api/settings', body: { set: { level: 'thorough' } } }]);
});

test('one switch by hand reads "Custom"; no level claims what a goal costs, though an older core still tells it; the sum of what is on', async () => {
  const own = { ...values, level: 'own' as const };
  open('work', keepsSettings(settings({ values: own, costs: { saver: 0.003, balanced: 0.0004 } })));
  expect(await screen.findByRole('radio', { name: /^Custom/, checked: true })).toBeTruthy();
  expect(document.querySelector('.levels')!.textContent).not.toContain('%');
  expect(screen.getByText(/on now 1,500 tokens$/)).toBeTruthy();
  await press(/^Explain the change/, 'switch');
  expect(await screen.findByText(/on now 2,600 tokens$/)).toBeTruthy();
});

test('without goals agents may still build screens, and that is switched off by itself', async () => {
  const sent = open('work');
  await press(/^Agents may open goals/, 'switch');
  expect(await screen.findByRole('switch', { name: /^Agents may open goals/, checked: false })).toBeTruthy();
  expect(screen.getByRole('switch', { name: /^Agents may build screens/, checked: true })).toBeTruthy();
  await press(/^Agents may build screens/, 'switch');
  expect(sent.map(({ body }) => body)).toEqual([{ set: { goals: false } }, { set: { surfaces: false } }]);
});

test('how deep helpers call helpers goes from one to five, and says for whom it holds', async () => {
  const sent = open('work', { ...keepsSettings(settings({ values: { ...values, delegation: { how: 'same', providers: [], atOnce: null } } })), '/api/agents': agentsOf(agent('claude', 'Claude', { abilities: { ...codex.abilities, layers: true } }), codex) });
  await unfold();
  const layers = await row('Layers of subagents');
  expect(layers.getByText(/Kept by Claude$/)).toBeTruthy();
  await userEvent.click(layers.getByRole('button', { name: '3' }));
  expect(choices()).toEqual(['1', '2', '3', '4', '5']);
  await press('5', 'menuitemradio');
  await waitFor(() => expect(sent.at(-1)!.body.set.delegation.layers).toBe(5));
});

test('no limit of helpers stands above eight, for all together and for one provider', async () => {
  const sent = open('work', keepsSettings(settings({ values: { ...values, delegation: { how: 'chosen', providers: [{ adapter: 'claude', upTo: null, atOnce: 2 }], atOnce: null } } })));
  const all = () => sent.at(-1)!.body.set.delegation;
  await userEvent.click((await row('Subagents running at once')).getByRole('button', { name: 'No limit' }));
  expect(choices()).toEqual(['No limit', '1', '2', '3', '4', '5', '6', '7', '8']);
  await press('8', 'menuitemradio');
  await waitFor(() => expect(all().atOnce).toBe(8));
  await press('8');
  await press('No limit', 'menuitemradio');
  await waitFor(() => expect(all().atOnce).toBe(null));
  await press('2');
  await press('No limit', 'menuitemradio');
  await waitFor(() => expect(all().providers).toEqual([{ adapter: 'claude', upTo: null }]));
});

test('providers are chosen with their dearest model; one that is not signed in leads to how', async () => {
  const sent = open('work');
  await screen.findByText('Give work to other agents');
  await press('Chosen', 'radio');
  await userEvent.click(await screen.findByRole('switch', { name: 'Claude' }));
  await press('Any model');
  await press('Claude Small', 'menuitemradio');
  await waitFor(() => expect(sent.at(-1)!.body.set.delegation).toEqual({ how: 'chosen', providers: [{ adapter: 'claude', upTo: 'claude-small' }], atOnce: 3 }));
  // The core refuses "chosen" with nobody in it: that is never asked for, neither at first nor when the last one goes.
  await userEvent.click(screen.getByRole('switch', { name: 'Claude' }));
  await waitFor(() => expect(sent.at(-1)!.body.set.delegation).toEqual({ how: 'off', providers: [], atOnce: 3 }));
  expect(sent.filter(({ body: { set: { delegation: { how, providers } } } }) => how === 'chosen' && providers.length === 0)).toEqual([]);
  expect(screen.getByRole('switch', { name: 'Claude', checked: false })).toBeTruthy();
  await waitFor(() => expect(screen.getByRole<HTMLInputElement>('radio', { name: 'Chosen' }).checked, 'it says what the core has').toBe(false));
  expect(screen.queryByRole('switch', { name: 'Codex' })).toBe(null);
  await press('How to sign in', 'link');
  expect(await screen.findByRole('button', { name: 'Sign in' })).toBeTruthy();
});

test('what Stop does with helpers stands where work is given to them', async () => {
  const sent = open('work', keepsSettings(settings({ values: { ...values, delegation: { ...values.delegation, how: 'same' } } })));
  await unfold();
  await press(/^Stopping a chat stops its subagents too/, 'switch');
  await waitFor(() => expect(sent.map(({ body }) => body.set)).toEqual([{ helpersOnStop: 'leave' }]));
});

test('whether an agent answers what its subagents ask permission for is off at first, and nothing where there are none', async () => {
  const sent = open('work', keepsSettings(settings({ values: { ...values, delegation: { ...values.delegation, how: 'same' } } })));
  await unfold();
  const one = await screen.findByRole('switch', { name: /^Agents may give subagents permission/ });
  expect(one.getAttribute('aria-checked') ?? String((one as HTMLInputElement).checked)).toBe('false');
  await userEvent.click(one);
  await waitFor(() => expect(sent.at(-1)!.body.set.delegation).toEqual({ ...values.delegation, how: 'same', parentAllows: true }));
  await press('Off', 'radio');
  await waitFor(() => expect(screen.queryByRole('switch', { name: /^Agents may give/ })).toBe(null));
});

test('chats get names or not, and from whom; while they get none nobody can be chosen for it', async () => {
  const sent = open('chat', { '/api/agents': agentsOf(agent('claude', 'Claude', { canName: true }), agent('pi', 'Pi')), '/api/programs': { programs: [] }, ...keepsSettings() });
  expect(screen.queryByRole('button', { name: 'Cheapest model' })).toBe(null);
  await press('The model of each chat');
  expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['The model of each chat', 'Claude']);
  await press(/Claude$/, 'menuitemradio');
  await press('Cheapest model');
  expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent)).toEqual(['Cheapest model', 'Claude Small', 'Claude Big']);
  await press('Claude Small', 'menuitemradio');
  expect(await screen.findByRole('button', { name: 'Claude Small' })).toBeTruthy();
  // The agent that is chosen already keeps its model.
  await press(/Claude$/);
  await press(/Claude$/, 'menuitemradio');
  await press(/Claude$/);
  await press('The model of each chat', 'menuitemradio');
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Claude Small' })).toBe(null));
  await press(/^Give new chats a name/, 'switch');
  await waitFor(() => expect(sent.map(({ body }) => body.set)).toEqual([
    { namedBy: { adapter: 'claude', model: null } }, { namedBy: { adapter: 'claude', model: 'claude-small' } }, { namedBy: null }, { nameChats: false },
  ]));
  await press('The model of each chat');
  await userEvent.keyboard('{ArrowDown}');
  expect(screen.queryByRole('menuitemradio')).toBe(null);
});

test('an agent whose helpers cannot be switched off is named', async () => {
  open('work', keepsSettings(settings({ helpersLeftOn: ['Pi'] })));
  expect(await screen.findByText('Pi still calls subagents of its own. CinderTrack cannot switch that off.')).toBeTruthy();
});

test('a project has its own way, and gives it back', async () => {
  const here = settings({ all: values, own: ['level', 'workflow', 'wants', 'readFrom', 'skills', 'delegation', 'goals'], skills: settings().skills.map((skill) => (skill.id === 'try-it' ? { ...skill, replacedBy: '.agents/skills/verify' } : skill)) });
  const sent = open('work', { '/api/settings': settings({ own: ['level'] }), '/api/settings?project=p': here, 'POST /api/settings': { ...settings({ all: values }), moved: null } });
  await screen.findByText('Level');
  expect(screen.queryByRole('button', { name: /^Same as all/ })).toBe(null);
  await press('All projects');
  await press('cindertrack', 'menuitemradio');
  expect(await screen.findByText('The repository\'s own is used: .agents/skills/verify')).toBeTruthy();
  await press('Same as all: Level');
  expect(sent).toEqual([{ method: 'POST', where: '/api/settings', body: { project: 'p', giveBack: ['level', 'workflow', 'wants', 'readFrom', 'skills', 'delegation', 'goals'] } }]);
  await waitFor(() => expect(screen.queryByRole('button', { name: /^Same as all/ })).toBe(null));
  // What is chosen stays when one leaves the page, also for the next test.
  await press('cindertrack');
  await press('All projects', 'menuitemradio');
});

test('a name that was not taken for one project does not stand there for the next', async () => {
  const own = () => settings({ all: values, own: [], values: { ...values, landing: { ...values.landing, how: 'merge' } } });
  open('projects:p', { '/api/settings?project=p': own, '/api/settings?project=q': own }, ['p', 'q'].map((id) => ({ id, name: `shop ${id}`, path: `/${id}`, missing: false })));
  const into = () => screen.findByRole<HTMLInputElement>('textbox', { name: 'Into the branch' });
  await userEvent.type(await into(), 'not a branch{Enter}');
  expect((await into()).value).toBe('not a branch');
  inReact(() => go({ view: 'settings', page: 'projects:q' }, { replace: true }));
  await waitFor(async () => expect((await into()).value).toBe(''));
});

test('stopping the server that did not work says so, also where the start at login cannot be read', async () => {
  open('server', { 'POST /api/stop': () => Response.json({ error: { code: 'failed', text: 'It does not want to' } }, { status: 500 }) });
  await press('Stop');
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop' }));
  expect(await screen.findByText('This did not work: It does not want to')).toBeTruthy();
});

test('the address says which project a page is about: opened with it, chosen here, and on the next page', async () => {
  const core = { '/api/settings?project=p': settings({ all: values, own: ['level'] }) };
  const at = () => location.pathname + location.search;
  open('work', core);
  inReact(() => go({ view: 'settings', page: 'work', project: 'p' }, { replace: true }));
  expect(await screen.findByRole('button', { name: 'Same as all: Level' }), 'as after a reload').toBeTruthy();
  inReact(() => go({ view: 'settings', page: 'work' }, { replace: true }));
  await waitFor(() => expect(at(), 'a link that says none keeps it').toBe('/settings/work?in=p'));
  await press('cindertrack');
  await press('All projects', 'menuitemradio');
  await waitFor(() => expect(at()).toBe('/settings/work'));
  await press('All projects');
  await press('cindertrack', 'menuitemradio');
  await waitFor(() => expect(at()).toBe('/settings/work?in=p'));
  await press('cindertrack');
  await press('All projects', 'menuitemradio');
  await waitFor(() => expect(at()).toBe('/settings/work'));
});

test('little effort first is off; what it came to is said only once it was measured, and one that saves nothing can be switched off', async () => {
  const anew = () => { cleanup(); forgetAnswers(); };
  const worth = (lowGoals: number, low: number | null, before: number | null) => ({ unit: 'share' as const, low: { goals: lowGoals, first: 7, median: low }, before: { goals: 12, effort: 'high', median: before } });
  open('work', keepsSettings());
  await unfold();
  expect((await screen.findByRole<HTMLInputElement>('switch', { name: /^As much as it takes/ })).getAttribute('aria-checked') ?? String(screen.getByRole<HTMLInputElement>('switch', { name: /^As much as it takes/ }).checked)).toBe('false');
  expect(screen.queryByText(/came through on the first step/)).toBeNull();
  anew();
  open('work', keepsSettings({ ...settings(), worth: worth(9, null, 0.019) }));
  expect(await screen.findByText('7 of 9 goals came through on the first step')).toBeTruthy();
  expect(screen.getByText('To compare, ten goals are needed on each side. So far: 9 and 12.')).toBeTruthy();
  anew();
  open('work', keepsSettings({ ...settings(), worth: worth(10, 0.008, 0.019) }));
  expect(await screen.findByText('In the middle a goal took 0.8% of the week, and with one effort from the beginning 1.9% (High). They were not the same goals.')).toBeTruthy();
  expect(screen.queryByText(/does not save/)).toBeNull();
  anew();
  const sent = open('work', keepsSettings({ ...settings({ values: { ...values, climbs: true } }), worth: worth(10, 0.018, 0.019) }));
  await screen.findByText(/It does not save anything here/);
  await userEvent.click(screen.getByRole('button', { name: 'Switch off' }));
  expect(sent.at(-1)!.body).toEqual({ set: { climbs: false } });
});

test('after how long an agent goes on without the person: never at first, by minutes or in the next morning', async () => {
  const sent = open('work', keepsSettings());
  const wait = async () => (await row('Go on without me after')).getByRole('button');
  expect((await wait()).textContent).toBe('Never');
  for (const [at, goOnAfter] of [[1, 10], [2, 60], [3, 'morning'], [0, null]] as const) {
    await userEvent.click(await wait());
    await userEvent.click((await screen.findAllByRole('menuitemradio'))[at]!);
    await waitFor(() => expect(sent.at(-1)!.body).toEqual({ set: { goOnAfter } }));
  }
});

test('a cap is chosen at one press, and one that was set elsewhere to another share stands among them', async () => {
  const sent = open('work', keepsSettings(settings({ values: { ...values, caps: { goal: 0.5, chat: 0.07 } } })));
  await userEvent.click((await row('Each goal')).getByRole('button', { name: '50%' }));
  await press('Never', 'menuitemradio');
  await waitFor(() => expect(sent.at(-1)!.body).toEqual({ set: { caps: { goal: null, chat: 0.07 } } }));
  await userEvent.click((await row('Each chat')).getByRole('button', { name: '7%' }));
  expect(choices()).toEqual(['Never', '0.5%', '1%', '2%', '3%', '5%', '7%', '10%', '20%', '30%', '50%']);
});

test('the layout changes at once, and goes back when it could not be kept', async () => {
  let refuse!: (answer: Response) => void;
  open('look', { 'POST /api/settings': () => new Promise((resolve) => (refuse = resolve)) });
  await press(/^Beside it/, 'radio');
  expect(document.documentElement.dataset.layout).toBe('beside');
  await inReact(async () => refuse(Response.json({ error: { code: 'failed', text: 'The disk is full' } }, { status: 500 })));
  await waitFor(() => expect(document.documentElement.dataset.layout).toBe('inline'));
  expect(screen.getByRole('alert').textContent).toContain('The disk is full');
});

test('how subagents at work are drawn is chosen by its picture, or not at all', async () => {
  const sent = open('look');
  const choice = within(await screen.findByRole('radiogroup', { name: 'Subagents at work' }));
  expect(choice.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).checked)).toEqual([...Array(4).fill(false), true]);
  await userEvent.click(choice.getByRole('radio', { name: 'Flap board' }));
  expect(sent.at(-1)!.body).toEqual({ set: { agentsDrawn: 'board' } });
  await waitFor(() => expect((choice.getByRole('radio', { name: 'Flap board' }) as HTMLInputElement).checked).toBe(true));
});

test('the page of a new chat is chosen by its picture', async () => {
  const sent = open('look');
  const choice = within(await screen.findByRole('radiogroup', { name: 'Page of a new chat' }));
  expect(choice.getAllByRole('radio').map((radio) => (radio as HTMLInputElement).checked)).toEqual([...Array(7).fill(false), true]);
  await userEvent.click(choice.getByRole('radio', { name: 'Summer Lagoon' }));
  expect(sent.at(-1)!.body).toEqual({ set: { startScene: 'lagoon' } });
  await waitFor(() => expect((choice.getByRole('radio', { name: 'Summer Lagoon' }) as HTMLInputElement).checked).toBe(true));
});

test('a setting is found by what stands on its page, marks need not be typed', async () => {
  await setLanguage('vi');
  open('work');
  await userEvent.type(screen.getByRole('searchbox'), 'phong chu');
  // The first link is the logo.
  expect(within(screen.getByRole('navigation')).getAllByRole('link').slice(1).map((link) => link.textContent)).toEqual(['Giao diện', 'Phông chữ của app', 'Phông chữ trong chat', 'Phông chữ code', 'Phông chữ']);
  await press('Phông chữ trong chat', 'link');
  expect(location.pathname).toBe('/settings/look');
  // It leads to the row, marks it, and stops doing so once a hand does something else.
  const row = await waitFor(() => { const found = document.querySelector<HTMLElement>('[data-found]'); expect(found).toBeTruthy(); return found!; });
  expect(row.textContent).toMatch(/^Phông chữ trong chat/);
  expect(row.contains(document.activeElement)).toBe(true);
  await userEvent.click(screen.getByRole('searchbox'));
  expect(row.hasAttribute('data-found')).toBe(false);
  await userEvent.clear(screen.getByRole('searchbox'));
  await userEvent.type(screen.getByRole('searchbox'), 'cho phep');
  await waitFor(() => expect(screen.getAllByRole('link', { name: 'Đã cho phép từ trước' }).length).toBeGreaterThan(0));
  await userEvent.clear(screen.getByRole('searchbox'));
  await userEvent.type(screen.getByRole('searchbox'), 'zzz');
  expect(screen.getByText('Không có cài đặt nào tên như vậy')).toBeTruthy();
});

test('a row that was changed gives it back in place, and one that was not has nothing to give back', async () => {
  const sent = open('look', keepsSettings(settings({ values: { ...values, colours: 'night' }, own: ['colours'] })));
  expect((await row('Text size')).queryByRole('button', { name: 'Reset to default' })).toBe(null);
  await userEvent.click((await row('Light and dark')).getByRole('button', { name: 'Reset to default' }));
  expect(sent.at(-1)!.body).toEqual({ giveBack: ['colours'] });
});

test('the page of the projects begins with them: a press opens one under its own name with a way back, and what holds for all is a place of its own', async () => {
  open('projects', { ...keepsSettings(), '/api/settings?project=p': settings(), '/api/agents?project=p': agentsOf(claude), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { agents: [] } });
  await userEvent.click((await part('Your projects')).getByRole('link', { name: 'cindertrack' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'cindertrack' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'What agents may do' })).toBeTruthy();
  await press('Projects');
  await press('For all projects', 'link');
  expect(await screen.findByRole('heading', { level: 1, name: 'For all projects' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'What agents may do' }), 'that belongs to one').toBe(null);
});

test('an address from the time when all projects shared one page opens the page of that project', async () => {
  open('projects', { '/api/settings?project=p': settings(), '/api/agents?project=p': agentsOf(claude), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { agents: [] } });
  inReact(() => go({ view: 'settings', page: 'projects', project: 'p' }, { replace: true }));
  expect(await screen.findByRole('heading', { level: 1, name: 'cindertrack' })).toBeTruthy();
  expect(location.pathname + location.search).toBe('/settings/projects%3Ap');
});

test('a project says what is its own and what comes from all; agents are not named in commits unless it is switched on', async () => {
  const all = { ...values, checkMinutes: 20 };
  const sent = open('projects:p', { ...keepsSettings(settings({ values: { ...values, landing: { how: 'merge', into: null, after: null } } })), '/api/settings?project=p': settings({ values: { ...all, tests: 'npm test' }, all, own: ['creditLines'] }), '/api/agents?project=p': agentsOf(claude), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { agents: [] }, 'POST /api/settings': { ...settings({ values: all, all }), moved: null } });
  expect((await part('Commands that check')).getByText('as for all projects')).toBeTruthy();
  const credits = await screen.findByRole('switch', { name: /^Agents name themselves in commits and pull requests/, checked: false });
  // The arrow beside it says that it is this project's own, and leads back.
  await userEvent.click(within(credits.closest<HTMLElement>('.leaf-switch')!).getByRole('button', { name: 'Same as all' }));
  expect(sent.at(-1)!.body).toEqual({ giveBack: ['creditLines'], project: 'p' });
});

test('a project is named anew, and archived with a way back; what stops that is said', async () => {
  let isBusy = true;
  const busy = () => (isBusy ? Response.json({ error: { code: 'busy', text: 'Agents are at work' } }, { status: 409 }) : Response.json({}));
  const sent = open('projects:p', { ...keepsSettings(), '/api/settings?project=p': settings(), '/api/agents?project=p': agentsOf(claude), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { agents: [] }, 'POST /api/projects/p': {}, 'POST /api/settings': { ...settings(), moved: null }, '/api/projects/p/trust': { state: 'yes', brought: [{ id: 'x', kind: 'command', agent: null, name: 'setup', runs: 'npm ci', file: '.cindertrack/commands.json', step: 'setup' }] }, 'DELETE /api/projects/p': busy, 'POST /api/projects/p/back': {} });
  await unfold();
  const name = await screen.findByRole('textbox', { name: 'Name' });
  await userEvent.clear(name);
  await userEvent.keyboard('{Enter}');
  expect(sent).toEqual([]);
  await userEvent.type(name, 'Shop{Enter}');
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/projects/p', body: { name: 'cindertrackShop' } });
  // What the repository brings is said as long as the person has nothing of their own.
  expect(await screen.findByText('Empty: what the repository brings, npm ci')).toBeTruthy();
  await userEvent.type(screen.getByRole('textbox', { name: 'Command in each new worktree' }), 'make ready{Enter}');
  expect(sent.at(-1)!.body).toEqual({ set: { setup: 'make ready' }, project: 'p' });
  await press('Archive');
  const why = await screen.findByText(/Agents are at work/);
  expect(why.closest('section')!.contains(screen.getByRole('button', { name: 'Archive' })), 'in the card it was pressed in').toBe(true);
  expect(lastNote()).toBeUndefined();
  isBusy = false;
  await press('Archive');
  await waitFor(() => expect(lastNote()?.text).toBe('1 project archived'));
  await takeBack(lastNote()!, String);
  expect(sent.at(-1)!.where).toBe('/api/projects/p/back');
});

test('an agent: what a new chat begins with; one that is missing says how to get it', async () => {
  const sent = open('agent-claude', { 'POST /api/agents/claude/start': {} });
  await userEvent.click(await (await part('New chats begin with')).findByRole('button', { name: 'Ask first' }));
  await press('Never ask', 'menuitemradio');
  expect(sent).toEqual([{ method: 'POST', where: '/api/agents/claude/start', body: { permission: 'free' } }]);
  inReact(() => go({ view: 'settings', page: 'agent-grok' }));
  expect(screen.getByText('Not installed on this computer')).toBeTruthy();
  expect(screen.getByRole('link', { name: 'Open the page that explains it' }).getAttribute('href')).toBe('https://x.ai');
});

test('an agent of one\'s own is tried first, and what is wrong with it is said', async () => {
  const added = agent('acp:cafe-noel', 'Café Noël', { own: { name: 'cafe-noel', command: 'cafe --acp' } });
  let isBroken = true;
  const sent = open('add-agent', { 'POST /api/agents/own': () => (isBroken ? Response.json({ error: { code: 'bad-agent', text: 'spawn cafe ENOENT' } }, { status: 400 }) : { agent: added }) });
  await press('Add…');
  await userEvent.type(screen.getByLabelText('Name'), 'Café Noël');
  await userEvent.type(screen.getByLabelText('Command'), 'cafe --acp{Enter}');
  expect((await screen.findByRole('alert')).textContent).toContain('spawn cafe ENOENT');
  isBroken = false;
  await press('Try and add');
  await waitFor(() => expect(location.pathname).toBe('/settings/agent-acp%3Acafe-noel'));
  expect(sent.at(-1)!.body).toEqual({ name: 'cafe-noel', label: 'Café Noël', command: 'cafe --acp' });
  expect([shortName('  My Agent 2! '), shortName('!!!'), shortName('a'.repeat(40))]).toEqual(['my-agent-2', '', 'a'.repeat(32)]);
});

test.each([['claude', claude], ['acp:cafe-noel', agent('acp:cafe-noel', 'Café Noël', { own: { name: 'cafe-noel', command: 'cafe --acp' } })]])('an agent that works is looked at again when the person says so, also one of their own: %s', async (id, now) => {
  let isAsked: true | undefined;
  const sent = open(`agent-${id}`, { '/api/agents': () => agentsOf({ ...now, isAsked }), 'POST /api/agents/look-again': () => { isAsked = true; return agentsOf({ ...now, isAsked }); } });
  await press('Check again');
  expect(sent).toEqual([{ method: 'POST', where: '/api/agents/look-again', body: { id } }]);
  expect((await screen.findByRole('button', { name: 'Checking…' })).getAttribute('aria-disabled')).toBe('true');
  isAsked = undefined;
  inReact(() => answersChanged(['agents']));
  expect(await screen.findByRole('button', { name: 'Check again' })).toBeTruthy();
});

const gemini = agent('gemini', 'Gemini CLI', { untried: true, isMet: false, signedIn: null, models: [], notices: [{ code: 'untried', text: '…' }] });
const amp = agent('amp', 'Amp', { untried: true, isMet: false, installed: false, toDo: { command: 'install amp' } });
const lost = agent('lost', 'Lost', { installed: false, toDo: null });

test('what one can get is listed, the untried ones under a fold, and what nobody can get is left out', async () => {
  open('add-agent', { '/api/agents': agentsOf(claude, grok, gemini, amp, lost) });
  const known = await part('Agents CinderTrack knows');
  expect(known.getByText('Grok')).toBeTruthy();
  expect(screen.queryByText('Amp')).toBe(null);
  await press(/Not tried by anyone/);
  expect(screen.getByText('Amp')).toBeTruthy();
  expect(screen.queryByText('Lost')).toBe(null);
  expect(within(screen.getByRole('navigation')).getByRole('link', { name: /Gemini CLI/ }), 'installed, so it has its page').toBeTruthy();
});

test('an untried agent is started only when the person says so, and what to know stands before the first chat', async () => {
  const met = { ...gemini, isMet: true, notices: [...gemini.notices!, { code: 'does-everything' as const, text: '…' }, { code: 'note' as const, text: 'Its threads lie elsewhere.' }] };
  let now = gemini;
  const sent = open('agent-gemini', { '/api/agents': () => agentsOf(claude, now), 'POST /api/agents/look-again': () => { now = met; return agentsOf(claude, now); } });
  expect(await screen.findByText('Installed, not tried here by anyone')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'New chats begin with' })).toBe(null);
  expect(screen.queryByRole('button', { name: 'Check again' }), 'Try does that').toBe(null);
  await press('Try');
  expect(sent).toEqual([{ method: 'POST', where: '/api/agents/look-again', body: { id: 'gemini' } }]);
  const notes = (await part('Before your first chat')).getAllByRole('listitem').map((one) => one.textContent);
  expect(notes).toEqual(['Gemini CLI was added from its maker\'s documents, so something may not fit yet', 'It cannot be held back: Gemini CLI changes files and runs commands in the project without asking', 'Its threads lie elsewhere.']);
  expect(screen.getByRole('heading', { name: 'New chats begin with' })).toBeTruthy();
});

test('what one of our agents has to say before the first chat is in the language of the person, and what a card says as it was written', async () => {
  await setLanguage('vi');
  const note = (text: string) => [{ code: 'note' as const, text }];
  const ours = 'Hermes asks before edits. Commands run without asking, but for those it finds dangerous. Even one of these a model of Hermes may allow by itself, and then nobody asks you: that is its own setting "approvals.mode", as it comes. A chat starts its own service, and with it the bots you have set up there.';
  const [hermes, lantern] = [agent('hermes', 'Hermes', { notices: note(ours) }), agent('own:lantern', 'Lantern', { notices: note('Its threads lie elsewhere.') })];
  open('agent-hermes', { '/api/agents': agentsOf(hermes, lantern) });
  expect(await screen.findByText(/^Hermes hỏi trước khi sửa file\..*"approvals\.mode"/)).toBeTruthy();
  inReact(() => go({ view: 'settings', page: 'agent-own:lantern' }));
  expect(await screen.findByText('Its threads lie elsewhere.')).toBeTruthy();
});

test('an agent by its card: only whole JSON is sent, what is wrong is said, and it can be taken away again', async () => {
  const added = agent('own:lantern', 'Lantern', { own: { name: 'lantern', command: 'lantern --json', isCard: true } });
  const told = { id: 'own:lantern', label: 'Lantern', program: '/bin/lantern', notes: [], said: '', kept: false };
  let isBroken = true;
  const sent = open('add-agent', { '/api/agents': agentsOf(claude, added), 'POST /api/agents': () => (isBroken ? { ...told, broken: ['No words of an answer were found.'] } : { ...told, broken: [], said: 'ok', kept: true }), 'DELETE /api/agents/cards/lantern': {} });
  await press('Add…');
  await press('Card', 'radio');
  const card = screen.getByLabelText('The card');
  await userEvent.click(card);
  await userEvent.paste('{"name": "lantern"');
  expect(screen.getByText('This is not complete JSON yet')).toBeTruthy();
  await press('Try and add');
  expect(sent).toEqual([]);
  await userEvent.type(card, '}');
  await press('Try and add');
  expect((await screen.findByRole('alert')).textContent).toContain('No words of an answer were found.');
  expect((card as HTMLTextAreaElement).value, 'what was written stays').toBe('{"name": "lantern"}');
  isBroken = false;
  await press('Try and add');
  await waitFor(() => expect(location.pathname).toBe('/settings/agent-own%3Alantern'));
  expect(sent.at(-1)).toEqual({ method: 'POST', where: '/api/agents', body: { card: { name: 'lantern' }, try: true } });
  await press('Remove this agent…');
  expect(await screen.findByRole('dialog', { name: 'Remove Lantern?' })).toBeTruthy();
  expect(sent.at(-1)!.method, 'asked first: the card is not known here any more').toBe('POST');
  await press('Remove');
  await waitFor(() => expect(sent.at(-1)!.where).toBe('/api/agents/cards/lantern'));
});

test('why a change was refused stands behind the last part, where it pushes nothing, and can be put away', async () => {
  open('work', { ...keepsSettings(settings({ values: { ...values, caps: { goal: 0.5, chat: 0.5 } } })), 'POST /api/settings': () => Response.json({ error: { code: 'cannot-together', text: 'A goal cannot be given more than the whole chat it belongs to.' } }, { status: 400 }) });
  await userEvent.click((await row('Each chat')).getByRole('button', { name: '50%' }));
  await press('30%', 'menuitemradio');
  const why = await screen.findByRole('alert');
  expect(why.textContent).toContain('A goal cannot be given more than the whole chat it belongs to.');
  expect(why.parentElement!.className).toBe('leaf');
  expect(why.nextElementSibling).toBe(null);
  await userEvent.click(within(why).getByRole('button', { name: 'Close' }));
  expect(screen.queryByRole('alert')).toBe(null);
});

test.each([['en', 'Never'], ['vi', 'Không bao giờ'], ['ja', 'しない']] as const)('chats that nobody touches are never archived at first, and that says so in %s', async (language, never) => {
  await setLanguage(language);
  open('chat', { '/api/programs': { programs: [] } });
  await press(never);
  expect(screen.getAllByRole('menuitemradio')[0]!.textContent).toBe(never);
});

test('the set of one\'s own has its row from the beginning, says how it comes, and is no choice', async () => {
  const sent = open('work');
  const own = await screen.findByRole<HTMLInputElement>('radio', { name: /^Custom/ });
  const rows = () => screen.getAllByRole('radio', { name: /^(?:Nothing added|Frugal|Balanced|Thorough|Custom)/ }).map((one) => one.closest('label')!.textContent);
  expect(own.disabled).toBe(true);
  const before = rows();
  expect(before.at(-1)).toBe('CustomComes by itself once you change a switch below');
  cleanup();
  forgetAnswers();
  open('work', keepsSettings(settings({ values: { ...values, level: 'own' } })));
  expect((await screen.findByRole<HTMLInputElement>('radio', { name: /^Custom/, checked: true })).disabled).toBe(false);
  expect(rows(), 'the same words, so the same height').toEqual(before);
  expect(sent).toEqual([]);
});

const onNow = 'This level has another agent check the work, so giving work is on now';
/** As the core moves what hangs together. */
function movesAsTheCore() {
  let now = settings({ values: { ...values, level: 'plain', wants: [] } });
  return {
    '/api/settings': () => now,
    'POST /api/settings': ({ set = {} }: SettingsWish) => {
      const next = { ...now.values, ...set } as SettingValues;
      const isOff = next.delegation.how === 'off';
      if (set.level) next.wants = set.level === 'balanced' ? ['tests', 'read'] : ['tests'];
      if (set.level && set.level !== 'balanced') next.delegation = { ...next.delegation, how: 'off' };
      if (set.level === 'balanced') next.delegation = { ...next.delegation, how: 'same' };
      if (set.skills) next.level = 'own';
      now = { ...now, values: next };
      return { ...now, moved: set.level === 'balanced' && isOff ? 'delegation' : null };
    },
  };
}

test('what had to move with a level stays said while one goes on, where it pushes nothing, until it is closed', async () => {
  open('work', movesAsTheCore());
  await press(/^Balanced/, 'radio');
  const notice = (await screen.findByText(onNow)).closest<HTMLElement>('.notice')!;
  expect(notice.parentElement!.className).toBe('leaf');
  expect(notice.nextElementSibling).toBe(null);
  await press(/^Explain the change/, 'switch');
  await screen.findByRole('radio', { name: /^Custom/, checked: true });
  expect(screen.getByText(onNow)).toBeTruthy();
  await userEvent.click(within(notice).getByRole('button', { name: 'Close' }));
  expect(screen.queryByText(onNow)).toBe(null);
});

test('what had to move with a level is not said any longer once it is not so', async () => {
  open('work', movesAsTheCore());
  await press(/^Balanced/, 'radio');
  expect(await screen.findByText(onNow)).toBeTruthy();
  await press(/^Frugal/, 'radio');
  await screen.findByRole('radio', { name: /^Frugal/, checked: true });
  expect(screen.queryByText(onNow)).toBe(null);
});

test('a font that went back to the default can be brought back', async () => {
  const sent = open('look', keepsSettings(settings({ values: { ...values, 'font-app': 'Courier' }, own: ['font-app'] })));
  await unfold();
  await userEvent.click((await screen.findByText('Font of the app')).closest('.leaf-line')!.querySelector('.leaf-line-end button')!);
  await press('Default', 'menuitemradio');
  expect(sent.at(-1)!.body).toEqual({ giveBack: ['font-app'] });
  await waitFor(() => expect(lastNote()?.text).toBe('Font of the app: reset to default'));
  await inReact(() => takeBack(lastNote()!, String));
  expect(sent.at(-1)!.body).toEqual({ set: { 'font-app': 'Courier' }, giveBack: [] });
});

test('a level chosen over a set of one\'s own can be taken back, one chosen over another level needs no way back', async () => {
  open('work', keepsSettings(settings({ values: { ...values, level: 'own' }, own: ['level'] })));
  await press(/^Balanced/, 'radio');
  await waitFor(() => expect(lastNote()).toMatchObject({ text: 'Your custom set was replaced', back: expect.any(Function) }));
  dropAll();
  await press(/^Frugal/, 'radio');
  await screen.findByRole('radio', { name: /^Frugal/, checked: true });
  expect(lastNote()).toBeUndefined();
});

test.each([['work', 'Changes here hold for cindertrack only'], ['tools', 'Changes here hold for cindertrack only'], ['skills', 'Shown as in cindertrack. What belongs to the project holds there only, what is yours holds for all projects']])('once a project is chosen the page %s says what a change holds for, with the way back', async (page, says) => {
  open(page, { '/api/settings?project=p': settings({ all: values }), '/api/agents?project=p': agentsOf(claude), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { agents: [] } });
  await screen.findByRole('button', { name: 'All projects' });
  expect(screen.queryByRole('button', { name: 'Back to all projects' })).toBe(null);
  inReact(() => go({ view: 'settings', page, project: 'p' }, { replace: true }));
  const back = await screen.findByRole('button', { name: 'Back to all projects' });
  expect(back.closest('.notice')!.querySelector('div')!.textContent).toBe(says);
  await userEvent.click(back);
  await waitFor(() => expect(location.pathname + location.search).toBe(`/settings/${page}`));
  expect(screen.queryByRole('button', { name: 'Back to all projects' })).toBe(null);
});

test('on the page of an agent a project chosen elsewhere is told where it counts, also when it has no rules of its own, with the way back', async () => {
  open('agent-claude', { '/api/agent-files/rules?agent=claude&project=p': { places: [] }, '/api/settings/environment?agent=claude': nothingSet });
  inReact(() => go({ view: 'settings', page: 'agent-claude', project: 'p' }, { replace: true }));
  await unfold();
  const back = await screen.findByRole('button', { name: 'Back to all projects' });
  expect(back.closest('.notice')!.textContent).toContain('Shown as in cindertrack');
  await userEvent.click(back);
  expect(location.search).toBe('');
  expect(screen.queryByRole('button', { name: 'Back to all projects' })).toBe(null);
});

test('the page of one project says that what one changes there holds for it alone, with the way to what holds for all', async () => {
  open('projects:p', { '/api/settings?project=p': settings({ all: values }), '/api/agents?project=p': agentsOf(claude), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { agents: [] } });
  const says = await screen.findByText((_, it) => it?.parentElement?.className === 'leaf' && it.textContent === 'Changes here hold for cindertrack only For all projects');
  await userEvent.click(within(says).getByRole('link', { name: 'For all projects' }));
  expect(await screen.findByRole('heading', { level: 1, name: 'For all projects' })).toBeTruthy();
});

test('text of a project is kept when one leaves the field, and empty means none', async () => {
  const sent = open('projects:all', keepsSettings(settings({ values: { ...values, tests: 'npm test' } })));
  const field = await screen.findByLabelText('Command that runs the tests');
  await userEvent.clear(field);
  expect(sent).toEqual([]);
  await userEvent.tab();
  expect(sent.at(-1)!.body).toEqual({ set: { tests: null } });
  expect(await screen.findByText('Saved')).toBeTruthy();
  await press('Merge and push', 'radio');
  await userEvent.type(await screen.findByLabelText('Into the branch'), 'custom{Enter}');
  await waitFor(() => expect(sent.at(-1)!.body).toEqual({ set: { landing: { how: 'merge-push', into: 'custom', after: null } } }));
  expect(screen.getByRole<HTMLInputElement>('radio', { name: 'The agent commits' }).checked, 'unless somebody says otherwise').toBe(true);
  await press('CinderTrack commits', 'radio');
  await waitFor(() => expect(sent.at(-1)!.body).toEqual({ set: { landing: { how: 'merge-push', into: 'custom', after: null, commits: 'app' } } }));
});

test('agents nobody can work with yet stand folded in the list, and are found by their name all the same', async () => {
  open('work');
  const list = within(await screen.findByRole('navigation', { name: 'Settings' }));
  expect(await list.findByRole('link', { name: /Claude/ })).toBeTruthy();
  expect(list.queryByRole('link', { name: /Codex/ })).toBeNull();
  await press('Other agents, 1');
  expect(list.getByRole('link', { name: /Codex/ })).toBeTruthy();
  await press('Other agents, 1');
  await userEvent.type(list.getByRole('searchbox'), 'codex');
  expect(list.getByRole('link', { name: /Codex/ })).toBeTruthy();
});

test('what cannot be is not kept and not changed in silence: it stays in the field with a word', async () => {
  const sent = open('projects:all', { ...keepsSettings(settings({ values: { ...values, landing: { how: 'merge', into: null, after: null } } })) });
  const [into, minutes] = [await screen.findByLabelText('Into the branch'), screen.getByLabelText('Stop a check after')];
  const write = async (field: HTMLElement, text: string) => { await userEvent.clear(field); await userEvent.type(field, `${text}{Enter}`); };
  await write(into, '..//bad branch??');
  expect(screen.getByRole('alert').textContent).toBe('This is no name for a branch');
  for (const wrong of ['0', '-5', 'abc', '1.5', '100000']) {
    await write(minutes, wrong);
    expect((minutes as HTMLInputElement).value).toBe(wrong);
    expect(screen.getAllByRole('alert').at(-1)!.textContent).toBe('A whole number from 1 to 240');
  }
  expect(sent).toEqual([]);
  await write(minutes, '45');
  await write(into, 'release/2');
  await waitFor(() => expect(sent.map(({ body }) => body.set)).toMatchObject([{ checkMinutes: 45 }, { landing: { into: 'release/2' } }]));
  expect(screen.queryByRole('alert')).toBe(null);
});

test('who is not signed in gives no names, unless that was chosen', async () => {
  open('chat', { '/api/agents': agentsOf(agent('claude', 'Claude', { canName: true, signedIn: false }), agent('pi', 'Pi', { canName: true })), '/api/programs': { programs: [] }, ...keepsSettings() });
  await press('The model of each chat');
  expect(screen.getAllByRole('menuitemradio').map((item) => item.textContent).join()).not.toContain('Claude,');
});

test('the page of the server sees by itself that the server is back', async () => {
  const house = (version: string) => ({ version, first: false, language: 'en', layout: 'inline', colours: 'night', computer: { name: 'mac', system: 'mac', home: '/home' }, device: { id: 'd', name: 'x' } });
  let version = '2.0';
  open('server', { '/api/house': () => Promise.resolve(Response.json(house(version))), '/api/settings/at-login': { can: true, isSo: false, state: 'off', log: '', logFile: '' }, '/api/settings/awake': {}, 'POST /api/stop': {} });
  await press('Stop');
  await userEvent.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Stop' }));
  expect(await screen.findByText('Stopped')).toBeTruthy();
  const line = FakeSocket.last;
  version = '2.1';
  inReact(() => line.close());
  await waitFor(() => expect(FakeSocket.last).not.toBe(line));
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [], goals: [], gone: [] }));
  await waitFor(() => expect(screen.queryByText('Stopped')).toBe(null));
  expect(await screen.findByText(/2\.1/)).toBeTruthy();
});

test('a row that only a project has is found with a project chosen, and the word leads to it', async () => {
  open('work', { ...keepsSettings(), '/api/settings?project=p': settings({ all: values }), '/api/settings/environment?project=p': nothingSet, '/api/settings/servers?project=p': { servers: [], agents: [] }, '/api/projects/p/browser': {} });
  await userEvent.type(screen.getByRole('searchbox'), 'agents may do');
  await press('What agents may do', 'link');
  await waitFor(() => expect(document.querySelector('[data-found]')?.textContent).toContain('What agents may do'));
  expect(await screen.findByRole('heading', { level: 1, name: 'cindertrack' })).toBeTruthy();
});

test('of many agents those last chatted with stand in the list, the others are folded, and a word finds them all', async () => {
  const many = Array.from({ length: 10 }, (_, at) => agent(`a${at}`, `Agent ${at}`, { signedIn: at !== 3 }));
  open('work', { '/api/agents': agentsOf(...many) });
  const named = () => screen.getAllByRole('link', { name: /^Agent \d/ }).map(({ textContent }) => /Agent \d/.exec(textContent)![0]);
  await waitFor(() => expect(named()).toHaveLength(5));
  inReact(() => void FakeSocket.last.says({ type: 'lists', whole: true, projects: [], chats: [chatLine('x', { adapter: 'a9', changedAt: 9 }), chatLine('y', { adapter: 'a7', changedAt: 8 })], goals: [], gone: [] }));
  // Who was used last is chosen by the chats; the order stays.
  await waitFor(() => expect(named()).toEqual(['Agent 0', 'Agent 1', 'Agent 2', 'Agent 7', 'Agent 9']));
  await press('Other agents, 5');
  // Those nobody can work with yet come last.
  expect(named().slice(5)).toEqual(['Agent 4', 'Agent 5', 'Agent 6', 'Agent 8', 'Agent 3']);
  await press('Other agents, 5');
  await userEvent.type(screen.getByRole('searchbox'), 'agent 6');
  expect(named()).toEqual(['Agent 6']);
});
