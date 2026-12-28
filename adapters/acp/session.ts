import type { McpServer, NewSessionResponse, SetSessionConfigOptionResponse } from '@agentclientprotocol/sdk';
import { RequestError } from '@agentclientprotocol/sdk';

import type { StartInput } from '../../protocol/commands.ts';
import type { Abilities } from '../contract.ts';
import { isKeyOver } from '../why.ts';
import { settingsOf, type Setter, type Settings } from './models.ts';
import { fieldsOf, trouble, type Fields, type Profile } from './profile.ts';
import { hideKeys, limits, type Wire } from './wire.ts';

/** Opening a session of an agent, and what its refusals mean. */

/** Corrects what a profile says by what the agent itself answers. The object stays the same: whoever holds it sees the change. */
export function learn(abilities: Abilities, answer: Wire['answer'], profile: Profile): void {
  const { sessionCapabilities: session, loadSession, promptCapabilities } = answer.agentCapabilities ?? {};
  Object.assign(abilities, {
    resume: Boolean(session?.resume ?? loadSession),
    branch: Boolean(fieldsOf(session).fork),
    images: Boolean(promptCapabilities?.image),
    steer: profile.steer === 'prompt' || (profile.steer === 'request' && fieldsOf(fieldsOf(answer._meta).steering).supported === true),
  });
}

/** What nearly every program says in one way or another when nobody is signed in, and when the plan is used up. */
export const soundsSignedOut = (text: string) => /no api key|\b401\b|credential|unauthori[sz]ed|not (?:logged|signed) in/i.test(text);
export const soundsLimited = (text: string) => /usage limit|rate limit|quota|\b429\b/i.test(text);

/** An error of the agent in our words, with its own beside it. `why`: what it says elsewhere when it is not let in. */
export function meaningOf(error: unknown, profile: Profile, why?: () => string | null | undefined): Error & { code: string } {
  if (!(error instanceof RequestError)) return error instanceof Error && 'code' in error ? (error as Error & { code: string }) : trouble('failed', String((error as Error)?.message ?? error));
  const data = fieldsOf(error.data);
  let text = [error.message, ...[data.details, data.message].filter((one) => typeof one === 'string' && !error.message.includes(one))].join(': ');
  if (error.code === -32000) text = hideKeys(why?.() ?? text);
  if (isKeyOver(text)) return trouble('agent-error', text);
  if (error.code === -32000 || soundsSignedOut(text)) {
    return trouble('signed-out', profile.signIn ? `${profile.label} is not signed in. Run \`${profile.signIn}\`. It says: ${text}` : `${profile.label} is not signed in. It says: ${text}`);
  }
  if (error.code === -32003 || soundsLimited(text)) return trouble('limit', text);
  return trouble('agent-error', text);
}

export async function signIn(wire: Wire, profile: Profile): Promise<void> {
  if (profile.hasAccount?.(wire.answer) === false) {
    throw trouble('signed-out', `${profile.label} is not signed in. Run \`${profile.signIn}\`. It says: ${(wire.answer.authMethods ?? []).map(({ name }) => name).join(', ')}`);
  }
  if (profile.authenticate) await wire.request('authenticate', { methodId: profile.authenticate }, limits.session);
}

export interface Opened { sessionId: string; settings: Settings; isNew: boolean }

/** What our tools are to the agent; null when it cannot reach them. */
export function serversFor(tools: StartInput['tools'], answer: Wire['answer'], { takesAddresses }: Pick<Profile, 'takesAddresses'>): McpServer[] | null {
  if (!tools) return [];
  if (!answer.agentCapabilities?.mcpCapabilities?.http && !takesAddresses) return null;
  return [{ type: 'http', name: 'cindertrack', url: tools.address, headers: [{ name: 'Authorization', value: `Bearer ${tools.token}` }] }];
}

export async function openSession(
  wire: Wire,
  wanted: { folder: string; moreFolders: readonly string[]; servers: McpServer[]; resume: { agentSession: string; asNew: boolean } | null },
  profile: Profile,
): Promise<Opened> {
  const { sessionCapabilities: session, loadSession } = wire.answer.agentCapabilities ?? {};
  const meta = profile.sessionMeta?.(wanted.servers.map((server) => server.name));
  const common: Fields = {
    cwd: wanted.folder, mcpServers: wanted.servers,
    ...(wanted.moreFolders.length && session?.additionalDirectories && { additionalDirectories: wanted.moreFolders }),
    ...(meta && { _meta: meta }),
  };
  const { resume } = wanted;
  const limitMs = profile.turnLeft ? limits.service : limits.session;
  if (!resume) {
    const answer = await wire.request<NewSessionResponse>('session/new', common, limitMs);
    return { sessionId: answer.sessionId, settings: settingsOf(answer), isNew: true };
  }
  const sessionId = resume.agentSession;
  if (resume.asNew && !fieldsOf(session).fork) throw trouble('cannot-branch', `${profile.label} cannot make a branch of a chat.`);
  const method = resume.asNew ? 'session/fork' : session?.resume ? 'session/resume' : loadSession ? 'session/load' : null;
  if (!method) throw trouble('session-gone', `${profile.label} cannot go on with a chat once its process is gone.`);
  try {
    const answer = fieldsOf(await wire.request(method, { ...common, sessionId }, limitMs)) as Partial<NewSessionResponse>;
    return { sessionId: answer.sessionId ?? sessionId, settings: settingsOf(answer), isNew: false };
  } catch (error) {
    // Never an empty chat in its place: the person has to know that the agent has forgotten this one.
    if (error instanceof RequestError && error.code !== -32000 && error.code !== -32003) {
      const { message } = meaningOf(error, profile);
      if (!profile.gone || profile.gone.test(message)) throw trouble('session-gone', `${profile.label} cannot open this chat any more: ${message}`);
    }
    throw error;
  }
}

/** `asksPerson`: the agent may ask about a value before it takes it, and a person takes as long as they like. */
export const setterFor = (wire: Wire, sessionId: string, settings: () => Settings, asksPerson = false): Setter => async (setting, value) => {
  const now = settings();
  const limitMs = asksPerson ? undefined : limits.session;
  if (setting.configId === null) {
    await wire.request('session/set_mode', { sessionId, modeId: value }, limitMs);
    return now.mode ? { ...now, mode: { ...now.mode, now: value } } : now;
  }
  const answer = await wire.request<SetSessionConfigOptionResponse | null>('session/set_config_option', { sessionId, configId: setting.configId, value }, limitMs);
  if (answer?.configOptions) return settingsOf(answer, now);
  return Object.fromEntries(Object.entries(now).map(([what, one]) => [what, one.configId === setting.configId ? { ...one, now: value } : one]));
};
