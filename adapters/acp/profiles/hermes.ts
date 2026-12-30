import type { McpServer } from '@agentclientprotocol/sdk';

import type { ModelChoice } from '../../contract.ts';
import { hermesPlaces } from '../places/hermes.ts';
import type { Profile } from '../profile.ts';
import { about, heard, hermesTools, isLeave, tidy } from './hermes-calls.ts';
import { hermesFiles, hermesPast, isFromHermes, modelsIn, turnLeft, usedSoFar } from './hermes-past.ts';

/** All that Hermes knows. Which of them a model has, it says only in a session with it. */
const efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const choiceOf = ({ provider, model }: { provider: string; model: string }): ModelChoice =>
  ({ id: `${provider}:${model}`, label: model, maker: provider, efforts, defaultEffort: null, fast: false, context: null, rank: 0 });

/** Of its own launch: each would freeze something into the session, the first that nothing is asked. */
const launch = ['HERMES_YOLO_MODE', 'HERMES_ACCEPT_HOOKS', 'HERMES_IGNORE_RULES', 'HERMES_SAFE_MODE', 'HERMES_IGNORE_USER_CONFIG', 'HERMES_SINGLE_QUERY_SESSION'];

/** Once Hermes was given tools for a session, it refuses its turns until it is named a server again, and an empty list means "as before". So this one has no tools. */
const without: McpServer = {
  name: 'none', command: process.execPath, env: [], args: ['-e', `
    require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
      const { id, method, params } = JSON.parse(line);
      if (id === undefined) return;
      const result = { initialize: { protocolVersion: params?.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'none', version: '1' } }, 'tools/list': { tools: [] }, ping: {} }[method];
      console.log(JSON.stringify({ jsonrpc: '2.0', id, ...(result ? { result } : { error: { code: -32601, message: 'There is no such method.' } }) }));
    });`],
};

/**
 * Hermes Agent of Nous Research. Not tried: the program was not at hand. Written from the source of its version 1.0.8. Its work is done by a service of its own
 * ("gateway"), of which `hermes acp` is only a window.
 */
export const hermes: Profile = {
  id: 'hermes',
  label: 'Hermes',
  places: hermesPlaces,
  untried: true,
  note: 'Hermes asks before edits. Commands run without asking, but for those it finds dangerous. Even one of these a model of Hermes may allow by itself, and then nobody asks you: that is its own setting "approvals.mode", as it comes. A chat starts its own service, and with it the bots you have set up there.',
  commands: [['hermes', 'acp']],
  home: 'https://hermesagent.com',
  installBy: 'curl -fsSL https://hermesagent.com/install.sh | bash',
  abilities: {
    steer: true, resume: true, branch: true, cutBack: false, images: true, changeInChat: true, fold: true, nativeGoal: false,
    permissions: ['ask', 'edits', 'free'], asks: ['permission', 'question'], ownHelpers: 'always-on', skills: 'as-text', tools: 'mcp', goesOnAlone: true, signOut: 'hermes logout',
  },
  signIn: 'hermes model',
  signInAway: 'hermes model --no-browser',
  // The way to sign in is always among them; a provider only where one is set up.
  hasAccount: ({ authMethods = [] }) => authMethods.some(({ id }) => id !== 'hermes-setup'),
  oldest: '1.0.8',
  // To ask it for its models begins a session, which starts its service with all its bots.
  mayProbe: false,
  models: (environment) => modelsIn(environment).map(choiceOf),
  // For `free` we say yes ourselves to each request for leave (`isLeave`) of a turn that was begun from here: that can be taken back at once, and nothing of it stays in Hermes.
  modes: { ask: 'ask', edits: 'workspace_session', free: 'ask' },
  start: () => ({ environment: Object.fromEntries(launch.map((name) => [name, undefined])) }),
  ownServers: ({ start }) => ({ servers: start.resume && !start.tools ? [without] : [], leftOut: [] }),
  // It reads everywhere, and edits elsewhere after a question.
  foldersAtStart: true,
  takesAddresses: true,
  // It ends each call of a session's own server after 30 seconds, and nothing changes that.
  longestCall: 25_000,
  gone: /\bnot_found\b/,
  turnLeft,
  editsFreely: isFromHermes,
  usedSoFar,
  steer: 'prompt',
  steerWord: '/steer ',
  namesFiles: true,
  // As Hermes reads them: whatever the letters, and whatever stands behind.
  notPassed: /^\s*\/(?:new|reset|clear|yolo|approvals?|approve)(?=\s|$)/i,
  oneText: true,
  busy: /\bsession_busy\b/,
  fold: '/compress',
  hands: false,
  outside: false,
  files: hermesFiles,
  past: hermesPast,
  heard,
  about,
  onlyPerson: true,
  isLeave,
  tools: hermesTools,
  tidy,
  widens: [],
  reason: 'description',
};
