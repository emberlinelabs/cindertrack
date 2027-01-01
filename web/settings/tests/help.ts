import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import type { Agent, Agents, SettingsAnswer, SettingsWish, SettingValues } from '../../../protocol/services.ts';

export const values: SettingValues = {
  level: 'saver', wants: ['tests'], readFrom: { lines: 200, files: 5 },
  skills: { lean: true, 'try-it': false, 'read-again': false, land: true, explain: false },
  delegation: { how: 'off', providers: [], atOnce: 3 }, caps: { goal: null, chat: null }, landing: { how: 'commit', into: null, after: null }, tests: null,
  checkMinutes: 10, setup: null, cleanup: null, language: null, layout: 'inline', colours: 'computer', palette: 'cinder', shape: 'cinder', startScene: 'none', agentsDrawn: 'none', 'text-size': 'normal', 'talk-size': 'normal', 'talk-space': 'normal', 'talk-width': 'normal', 'font-app': '', 'font-talk': '', 'font-code': '', 'code-size': 'small', 'code-lines': true, 'code-wrap': false, usageAtFoot: 'chat', sendWith: 'enter', vimKeys: false, keys: {}, notesAhead: false, suggestNext: false, thoughts: false, ringsHidden: false, ringsFor: { asks: true, ready: true, failed: true, done: false }, goOnAfterLimit: true, foldEarly: true, foldFrom: 200_000, tidyAfter: 'never', tidyLanded: false,
  agentsReadShells: false, agentsChats: 'off', agentsChatsWide: false, agentsShells: false, agentsBrowser: false, agentsLook: false, agentsSimulator: false, agentsScreen: 'asked', treesIn: '', branchNames: 'goal/{name}', goals: true, workflow: null, workflows: [], surfaces: true, holds: true, goOnAfter: null, climbs: false, creditLines: false, openIn: '', htmlIn: 'app', keepAwake: 'working', tellNewer: true, helpersOnStop: 'stop', nameChats: true, namedBy: null,
};
export const settings = (more: Partial<SettingsAnswer> = {}): SettingsAnswer => ({
  values, own: [], all: null, first: values, perProject: ['level', 'wants', 'readFrom', 'skills', 'delegation', 'caps', 'landing', 'tests', 'checkMinutes'],
  skills: [{ id: 'lean', tokens: 900, replacedBy: null }, { id: 'try-it', tokens: 700, replacedBy: null }, { id: 'read-again', tokens: 800, replacedBy: null }, { id: 'land', tokens: 600, replacedBy: null }, { id: 'explain', tokens: 1100, replacedBy: null }],
  costs: {}, helpersLeftOn: [], ...more,
});
export const agent = (id: string, label: string, more: Partial<Agent> = {}): Agent => ({
  id, label, own: null, state: 'known', trouble: null, at: 1, installed: true, version: '1.0', signedIn: true, account: null, toDo: null,
  abilities: { steer: true, resume: true, branch: true, cutBack: true, images: true, changeInChat: true, fold: true, nativeGoal: false, permissions: ['ask', 'edits', 'free'], asks: ['permission'], ownHelpers: 'can-switch-off', skills: 'per-chat', tools: 'mcp', signOut: `${id} logout`, ...(id === 'claude' && { notesAhead: true }) },
  models: [
    { id: `${id}-small`, label: `${label} Small`, efforts: ['low'], defaultEffort: 'low', fast: false, context: null, rank: 1 },
    { id: `${id}-big`, label: `${label} Big`, efforts: ['low', 'high'], defaultEffort: 'high', fast: false, context: null, rank: 2 },
  ],
  start: { model: null, effort: null, permission: 'ask', fast: false }, chosen: { all: {}, project: null }, ...more,
});

/** A core behind `fetch`: `answer` says what it gives, and `sent` keeps what was sent to it. */
export function coreOf(answers: Record<string, unknown>) {
  const sent: { method: string; where: string; body: any }[] = [];
  vi.stubGlobal('fetch', vi.fn(async (where: string, how: RequestInit = {}) => {
    const { method = 'GET', body } = how;
    // A glance at the agents changes nothing, and every page of an agent has one.
    if (method !== 'GET' && !where.endsWith('/agents/glance')) sent.push({ method, where, body: body && JSON.parse(String(body)) });
    const known = answers[`${method} ${where}`] ?? answers[where];
    const answer = typeof known === 'function' ? await known(body && JSON.parse(String(body))) : known;
    if (answer === undefined) return Response.json({ error: { code: 'not-found', text: `Nothing at ${method} ${where}` } }, { status: 404 });
    return answer instanceof Response ? answer : Response.json(answer);
  }));
  return sent;
}
/** Keeps settings as the core does, without what hangs together: a test says that by `moved`. */
export function keepsSettings(start = settings(), moved: string | null = null) {
  let now = start;
  return {
    '/api/settings': () => now,
    'POST /api/settings': ({ set = {} }: SettingsWish) => {
      now = { ...now, values: { ...now.values, ...set } as SettingValues };
      return { ...now, moved };
    },
  };
}
/** Opens what stands folded at the end of a page. It may be open from the page before. */
export async function unfold(): Promise<void> {
  const fold = await screen.findByRole('button', { name: /^Advanced/ });
  if (fold.getAttribute('aria-expanded') !== 'true') await userEvent.click(fold);
}
export const agentsOf = (...agents: Agent[]): Agents => ({ agents, first: agents[0]?.id ?? null, presets: [] });
