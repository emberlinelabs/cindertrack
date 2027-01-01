import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';

import { forAgent } from '../../protocol/efforts.ts';
import type { Abilities } from '../../adapters/contract.ts';
import type { Fence, StartInput } from '../../protocol/commands.ts';
import { machineOf } from '../../protocol/machines.ts';
import { fenceWords } from '../fence.ts';
import type { OwnAgent } from '../agent-files/own-agents.ts';
import type { startsWith } from '../agent-tools/start.ts';
import { insist, realOf, type Grounds } from '../files/grounds.ts';
import { insistOnHands } from '../hands/gate.ts';
import { askedBeside, type Chat } from '../store/chats.ts';
import type { Store } from '../store/open.ts';
import { programAt } from '../programs.ts';
import type { Files } from './files.ts';
import { furtherOf } from './move.ts';
import { hasHeard, toldOf } from './other-agent.ts';
import { onlyAnswer, onlyReading, standsBeside } from './beside.ts';
import { refuse } from './refuse.ts';

/** The setting that lets an agent say what the person may want to write next. */
export const suggestNext = 'suggest-next';
/** The setting, for all projects: the summary is written before the context is full. */
export const notesAhead = 'notes-ahead';

export interface StartPorts {
  store: Store;
  now(): number;
  files: Files;
  grounds: Grounds;
  /** The person's shell environment, with what was set for the agent and the project. */
  environment(of: { agent: string; project?: string; folder?: string; account?: string | undefined }): NodeJS.ProcessEnv;
  /** The folder of one of several accounts with an agent, and what in it its own chats may read (`accounts.ts`). */
  accountPlace?(agent: string, account: string | undefined): { folder: string; open: string[] } | null;
  /** What the person adds to the command line of the agent. */
  argsOf?(adapter: string): string[];
  /** The command line of an agent the person has named. */
  ownAgent?(adapter: string): StartInput['ownAgent'];
  /** The card of an agent the person has added. */
  ownCard?(adapter: string): StartInput['ownCard'];
  /** The folder with the command `cindertrack`, for agents that have our tools in their shell. */
  commands: string;
  /** What the person agreed to of what the project's folder brings along, and the rules that we keep for this agent (`trust.ts`). */
  agreed(projectId: string, adapter: string): string[];
  /** What of our own data is closed to agents (`closed.ts`). */
  closed?: StartInput['closed'];
  /** Where the fence of a chat stands that has one; throws when there can be none. */
  fence?(at: { projectId: string; folder: string; moreFolders: string[] }): Fence;
  /** One of the person's own agents or profiles, by its name. */
  roleOf?(chat: Pick<Chat, 'adapter' | 'projectId'>, name: string): Pick<OwnAgent, 'name' | 'words' | 'model' | 'settings'> | undefined;
  /** How the person calls a computer that is reached over ssh alone. */
  machineName?(machine: string): string;
  /** Tools, skills and words by the settings of the chat. */
  startsWith: ReturnType<typeof startsWith>;
}

/** The session as far as the agent can take it up; null: it begins anew. */
export function sessionOf({ resumeFrom, agentSession }: Chat, abilities: Abilities): StartInput['resume'] {
  if (!resumeFrom) return agentSession && abilities.resume ? { agentSession, asNew: false } : null;
  const { agentSession: from, upTo } = resumeFrom;
  if (upTo === null) return abilities.branch ? { agentSession: from, asNew: true } : null;
  return abilities.cutBack ? { agentSession: from, asNew: true, upTo } : null;
}

/** Not their folders: those change with each version. */
const idsOf = (skills: StartInput['skills']) => skills.map(({ id }) => id);

/** For a chat that goes on: its next runner gets the tools and the words of its settings as they are then, and is told them. Its role and the folders it may read stay. */
export const lookedAtAnew = (start: Chat['start']): Chat['start'] => start && { ...start, program: '', toolNames: [] };

/** What the next runner of this chat is begun with. */
export function startFor({ store, now: time, files, grounds, environment, startsWith, ownAgent, ownCard, argsOf, roleOf, agreed, commands, closed: closedToAll, accountPlace, fence: fenceFor, machineName = (machine) => machine }: StartPorts, chat: Chat, abilities: Abilities, credits?: StartInput['credits']): StartInput {
  const { id, adapter, folder, options } = chat;
  // Whatever begins an agent, a person, a schedule or another agent, comes by here.
  for (const place of [folder, store.projects.list().find((project) => project.id === chat.projectId)!.path]) insist(grounds, place);
  const machine = machineOf(chat.projectId);
  if (machine !== null) insistOnHands(abilities, { label: 'This agent', machine: machineName(machine) });
  const now = startsWith(id, abilities);
  const resume = sessionOf(chat, abilities);
  const program = programAt('runner/main');
  const toolsNow = now.offers.map(({ name }) => name);
  let { start } = chat;
  // Asked for by the person, or another agent was here meanwhile.
  const isAsked = start?.program === '';
  // Without this a chat would never get what an update brought. New words alone are not worth its prompt cache, unless they were asked for.
  const isSame = (began: NonNullable<Chat['start']>) =>
    isDeepStrictEqual([began.toolNames, idsOf(began.skills)], [toolsNow, idsOf(now.skills)]) && (!isAsked || (began.preface || null) === (now.preface || null));
  const isOther = start !== null && start.program !== program && !isSame(start);
  // An update nobody waits for is not worth a cache that is still warm: it is looked at again before the next runner. Where a tool is gone the cache is lost anyway.
  const waits = isOther && !isAsked && resume !== null && (chat.warmUntil ?? 0) > time() && start!.toolNames.every((name) => toolsNow.includes(name));
  const isRenewed = isOther && !waits;
  // A new session is begun with the words of now.
  if (start?.begunWith && !resume) store.chats.change(id, { start: (start = { ...start, begunWith: undefined, wordsSince: undefined }) });
  // A chat that was taken over has a session, but no runner of ours has told it anything yet.
  const prefaceTold = start !== null && resume !== null && !isRenewed && (start.wordsSince === undefined || hasHeard(store, id, start.wordsSince));
  if (!start) {
    const { skills, helpers, layers, creditLines, serversOff, preface } = now;
    const role = options.as === undefined || !abilities.beginsAs ? undefined : roleOf?.(chat, options.as);
    // In a chat that goes on elsewhere, such as in another project, it may be missing; one that begins must be what was chosen.
    if (options.as !== undefined && !role && store.olderRows(id, Number.MAX_SAFE_INTEGER, 1).items.length === 0) refuse('cannot', `"${options.as}" is not there any more, so nothing was begun as it.`);
    start = {
      skills, helpers, layers, creditLines, serversOff, preface, toolNames: toolsNow, program, moreFolders: [files.folderOf(id)],
      ...(resume && { begunWith: { preface: null, skills: [] }, wordsSince: chat.seq }),
      ...(role && { as: { name: role.name, words: role.words, ...(role.settings && { settings: role.settings }) }, ...(role.model && { model: role.model }) }),
    };
    store.chats.change(id, { start });
  } else if (start.program !== program && !waits) {
    const { offers: _, ...renewed } = now;
    const words = resume && { begunWith: start.begunWith ?? { preface: start.preface, skills: start.skills }, wordsSince: chat.seq };
    start = { ...start, ...(isRenewed && { ...renewed, preface: renewed.preface ?? null, toolNames: toolsNow, ...words }), program };
    store.chats.change(id, { start });
  }
  const { toolNames, preface, model, wordsSince: _, program: __, ...fixed } = start;
  // Only those the chat began with or an update brought: another list would throw its prompt cache away.
  const offers = now.offers.filter(({ name }) => toolNames.includes(name));
  const moreFolders = [...new Set([...fixed.moreFolders, ...furtherOf(store, id)])];
  const whole = options.permission === 'fenced' ? fenceFor?.({ projectId: chat.projectId, folder, moreFolders }) : undefined;
  const fence = whole && standsBeside(store, id) ? onlyReading(whole, realOf(files.folderOf(id))) : whole;
  if (options.permission === 'fenced' && !fence) throw Object.assign(new Error('No fence could be put around the agent, so it was not started.'), { code: 'no-fence' });
  // Each session hears of it once; the name of a new one nobody knows before its next start.
  const heard = store.settings.get(id, 'fence-told');
  const isNew = fence !== undefined && (resume === null || (heard !== 'new' && heard !== resume.agentSession));
  if (fence) store.settings.set(id, 'fence-told', resume?.agentSession ?? 'new');
  const said = toldOf(store, id, resume);
  const told = [said, !resume && said && store.settings.get(id, askedBeside) === true && onlyAnswer, isNew && fenceWords(fence)].filter(Boolean).join('\n\n');
  // A service that works for every project would keep the variables of the first for all others.
  const given = environment({ agent: adapter, account: options.account, ...(!abilities.goesOnAlone && { project: chat.projectId, folder }) });
  // Its home lies in our own data then, which is closed: it may see there what its agent works with, and no key.
  const place = accountPlace?.(adapter, options.account);
  const closed = place ? closedToAll?.map((one, at) => (at === 0 ? { ...one, open: [...one.open, ...place.open] } : one)) : closedToAll;
  const withCommand = abilities.tools === 'command' && { PATH: [commands, given.PATH].filter(Boolean).join(path.delimiter) };
  const known = Object.entries({ ...given, ...withCommand }).filter((entry): entry is [string, string] => entry[1] !== undefined);
  return {
    chatId: id, adapter, folder, options: { ...forAgent(options), model: options.model ?? model ?? null }, resume, ...fixed,
    ...(abilities.suggests && store.settings.get('all', suggestNext) === true && { suggests: true }),
    ...(abilities.notesAhead && store.settings.get('all', notesAhead) === true && { notesAhead: true }),
    moreFolders, fence: fence && place ? { ...fence, shown: [...fence.shown, place.folder] } : fence,
    tools: null,
    // Without one the agent is given no server at all.
    ...(offers.length > 0 && { offers }),
    preface: preface || null, prefaceTold, ...(told && { told }),
    closed,
    environment: Object.fromEntries(known),
    outputs: path.join(files.folderOf(id), 'whole'),
    agreed: agreed(chat.projectId, adapter),
    // They could bring back what an agent has to do without there.
    ...(machine === null ? { moreArgs: argsOf?.(adapter) } : { handsOff: true as const }),
    ownAgent: ownAgent?.(adapter),
    ownCard: ownCard?.(adapter),
    ...(credits && { credits }),
  };
}
