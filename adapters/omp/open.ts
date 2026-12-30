import { existsSync } from 'node:fs';
import { stripVTControlCharacters } from 'node:util';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { bringsOf, mayLoad } from '../brings.ts';
import type { LiveAgent } from '../contract.ts';
import { beginTurn, endTurn, newCourse } from '../pi/events.ts';
import { handsFile, homeOf } from '../pi/find.ts';
import { createLine } from '../pi/line.ts';
import { trouble } from '../pi/link.ts';
import { bodyOf } from '../pi/message.ts';
import { nameOf } from '../pi/models.ts';
import { checkFolder, fileIn } from '../pi/session.ts';
import { createWords } from '../pi/standing.ts';
import type { JsonRecord } from '../pi/wire.ts';
import { textOf } from '../planned.ts';
import { about } from './about.ts';
import { createAsking } from './asks.ts';
import { read, ways } from './events.ts';
import { usableOmp } from './find.ts';
import { sessionFolders } from './folders.ts';
import { startOmp, type OmpLink } from './link.ts';
import { askOmp, type OmpModel } from './models.ts';
import { ompPlaces } from './places.ts';

export const permissions: readonly Permission[] = ['ask', 'edits', 'free'];

const { label } = about;
const setupLimit = 30_000;
const stopLimit = 10_000;
/** All we want to hear: what a later OMP adds cannot surprise us. */
const wanted = [
  'agent_start', 'message_start', 'message_update', 'message_end', 'tool_execution_start', 'tool_execution_update', 'tool_execution_end', 'notice',
  'auto_compaction_start', 'auto_compaction_end', 'manual_compaction_start', 'manual_compaction_end', 'auto_retry_start', 'retry_fallback_applied', 'goal_updated',
];
/** Without hands every call is held against the list of ours (`asks.ts`), also in "Never ask": an extension of the person may bring a tool. */
const modeOf = (permission: Permission, handsOff?: boolean) => (permission === 'free' && !handsOff ? 'yolo' : 'always-ask');
/** The name of a model may hold a slash too. */
const partsOf = (model: string) => ({ provider: model.slice(0, model.indexOf('/')), modelId: model.slice(model.indexOf('/') + 1) });
/** All levels OMP knows. Anything else behind a colon belongs to the name of the model. */
const effortBehind = /:(?:off|minimal|low|medium|high|xhigh|max|persistent|auto)$/;
const isModelGone = ({ message }: Error) => /^(?:Could not restore model|Model not found)/.test(message);
const modelGone = ({ message }: Error) => trouble('model-gone', `${message}\nChoose another model.`);

export async function open(start: StartInput, pass: (event: AgentEvent) => void): Promise<LiveAgent> {
  const environment: NodeJS.ProcessEnv = { ...process.env, ...start.environment };
  const options: AgentOptions = { ...start.options };
  checkPermission(options.permission);
  if (!existsSync(start.folder)) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (start.resume?.upTo !== undefined) throw trouble('cannot-cut', `${label} cannot cut the chat at this row, nothing was sent`);
  const omp = await usableOmp(environment);

  const home = homeOf(environment);
  const course = newCourse(newId, { folder: start.folder, home, textOf }, ways);

  let link: OmpLink | null = null;
  /** How the process that runs asks: it is fixed when it starts. */
  let mode = '';
  /** Which chat OMP is in. A new one is nobody's, and has no file, before OMP has taken its first message; `isKept` from then on. */
  let session: { id: string; file?: string; isKept: boolean } | null = null;
  let model: OmpModel | null = null;
  let announced = '';
  let isOpen = false;
  let closing: Promise<void> | null = null;
  /** The prompt whose end is the end of the turn. Those that were steered have ends of their own. */
  let promptId = '';
  /** What came before OMP has said that it has the message. */
  let early: JsonRecord[] = [];
  /** What OMP itself carries out behind "/"; all else goes to the model. It says so as it starts, and again when they change. */
  let commands: Set<string> | null = null;
  const isCommand = (text: string) => {
    const word = /^\/(\S*)/.exec(text)?.[1];
    // Its name ends at a colon too, but for those that have one in it, such as `skill:tidy`.
    return word !== undefined && (!commands || commands.has(word) || commands.has(word.split(':')[0]!));
  };
  /** Steered messages that OMP never read. */
  const returned = new Set<string>();

  const tell = (...events: AgentEvent[]) => {
    if (closing) return;
    for (const event of events) {
      if (event.type === 'folded') words.folded();
      pass(event);
    }
  };
  const say = (level: 'info' | 'warning', text: string) => tell({ type: 'said', itemId: newId(), level, text });

  let turnOver = Promise.withResolvers<void>();
  let aborting: Promise<unknown> = Promise.resolve();
  let prompting: Promise<unknown> | null = null;
  let folding = false;
  const words = createWords(start);
  const line = createLine(label, { isClosed: () => closing !== null, isInTurn: () => course.turnId !== null, aborting: () => aborting });
  const asking = createAsking({ course, tell, start, home, options, link: () => link, isOpen: () => isOpen });

  const over = (events: AgentEvent[]) => {
    asking.drop();
    for (const { message } of course.steered.splice(0)) if (message) returned.add(message.id);
    tell(...events);
    turnOver.resolve();
  };
  const finish = (how: 'stopped' | 'failed', error?: { code: string; text: string }) => over(endTurn(course, how, error));
  /** Ends the turn as its last answer ended. */
  const settle = () => over(read(course, { type: 'agent_settled' }));

  const hear = (record: JsonRecord) => {
    if (record.type === 'extension_ui_request') return asking.hear(record);
    if (record.type === 'available_commands_update') {
      if (Array.isArray(record.commands)) commands = new Set(record.commands.flatMap(({ name, aliases }) => [name, ...(aliases ?? [])]));
      return;
    }
    // The end of what was before this message is not its end; behind its result it is.
    if (prompting && !course.turnId) return void ((record.type !== 'session_settled' || early.some(({ type, id }) => type === 'prompt_result' && id === promptId)) && early.push(record));
    if (record.type === 'command_output') {
      const text = stripVTControlCharacters(String(record.text));
      return course.turnId ? tell({ type: 'words', itemId: newId(), who: 'agent', full: text }) : say('info', text);
    }
    if (record.type === 'prompt_result') return onResult(record);
    // Not at the end of the agent's own turn: a job in the background may still wake it.
    if (record.type === 'session_settled') return course.turnId ? settle() : undefined;
    if (record.type === 'retry_fallback_applied') return announce(String(record.to).replace(effortBehind, ''));
    if (record.type === 'agent_start' && !course.turnId) turnOver = Promise.withResolvers();
    tell(...read(course, record));
  };

  function onResult({ id, status, error, agentInvoked, sessionSettled }: Record<string, any>): void {
    if (id !== promptId || !course.turnId) return;
    // What the model said last is told already; here stands why it never came to that.
    if (status === 'error' && course.last.reason !== 'error') course.last = { reason: 'error', error: String(error?.message ?? '') };
    if (status === 'aborted') course.last = { reason: 'aborted', error: '' };
    if (agentInvoked === false || sessionSettled === true) settle();
  }

  /** Starts OMP and makes sure that it is what was asked for: where another OMP has the chat open it goes on in a file of its own, without a refusal. */
  async function launch(): Promise<OmpLink> {
    if (closing) throw trouble('closed', 'The chat is closed, nothing was sent');
    const brought = bringsOf(ompPlaces, start.folder, { home, environment });
    if (!mayLoad(brought, start.agreed)) throw trouble('not-agreed', `${label} cannot leave out what this folder brings along, and nobody has agreed to it here: ${[...new Set(brought.map(({ file }) => file))].join(', ')}. Agree to it, or choose another agent.`);
    const id = session?.isKept ? session.id : start.resume?.agentSession;
    const file = id && ((session?.isKept && session.file) || fileIn(sessionFolders(environment), id));
    if (file) checkFolder(file, start.folder);
    mode = modeOf(options.permission, start.handsOff);
    const args = ['--approval-mode', mode];
    if (options.model) args.push('--model', options.model);
    if (options.effort) args.push('--thinking', options.effort);
    for (const skill of words.standing.skills) args.push('--skill', skill.folder);
    for (const folder of start.handsOff ? [] : start.moreFolders) args.push('--add-dir', folder);
    if (words.standing.preface) args.push('--append-system-prompt', words.standing.preface);
    // Nothing of its own, of the person's extensions or of a server stays: only ours, brought by an extension.
    if (start.handsOff) args.push('-e', handsFile, '--tools', start.tools?.names.join() || 'none', '--only-mcp=none', '--no-lsp', '--no-skills');
    args.push(...(start.moreArgs ?? []));
    const next = startOmp({ path: omp, args, folder: start.folder, environment, hear });
    link = next;
    void next.gone.then(() => {
      if (link !== next) return;
      link = null;
      if (course.stopping) finish('stopped');
      else finish('failed', { code: 'ended', text: `${label} ended before the turn was finished${next.lastWords()}` });
    });
    const ask = (command: JsonRecord) => next.ask(command, setupLimit);
    try {
      await next.begun;
      if (id) {
        // One that cannot say so knows of no other either.
        const lease = await ask({ type: 'get_session_lease', sessionIds: [id] }).catch(() => null);
        if (lease?.held?.includes(id)) throw trouble('open-elsewhere', `This chat is open in ${label} on the computer. Close it there first.`);
        // By a flag a model that is gone would end OMP; so it says why, and stays.
        await ask({ type: 'switch_session', ...(file ? { sessionPath: file } : { sessionId: id }), ...(options.model && partsOf(options.model)) }).catch((error: Error) => {
          if (isModelGone(error)) throw modelGone(error);
          throw /^Session /.test(error.message) ? trouble('session-gone', error.message) : error;
        });
        if (options.effort) await ask({ type: 'set_thinking_level', level: options.effort });
      }
      await ask({ type: 'set_event_filter', events: wanted, messageUpdates: 'delta' });
      const state = await ask({ type: 'get_state' });
      if (id && state.sessionId !== id) throw trouble('session-gone', `${label} began another chat instead of this one, nothing was sent`);
      if (options.model && nameOf(state.model) !== options.model) throw trouble('model-gone', `${label} does not take the model ${options.model} and stays with ${nameOf(state.model)}. Nothing was sent.`);
      // One that is there OMP has told already. Without one it says nothing, and it may have been dropped in its own terminal meanwhile.
      if (id && !session && !state.goal) tell({ type: 'native-goal', text: null });
      session = { id: state.sessionId, file: state.sessionFile, isKept: id !== undefined };
      setModel(state);
      return next;
    } catch (error) {
      if (link === next) link = null;
      await next.end();
      const { code, message } = error as Error & { code?: string };
      throw code === 'ended' || code === 'no-answer' ? trouble('does-not-start', `${message.replace(/\.$/, '')}. Nothing was sent.`) : error;
    }
  }
  /** The process that runs, or another one where this one asks otherwise than was chosen meanwhile. */
  async function ready(): Promise<OmpLink> {
    const before = link;
    if (before && mode !== modeOf(options.permission, start.handsOff)) {
      link = null;
      await before.end();
    }
    return link ?? launch();
  }

  function setModel(state: { model: OmpModel; thinkingLevel: string }): void {
    model = state.model;
    course.contextSize = model.contextWindow ?? 0;
    if (!options.effort || state.thinkingLevel === options.effort) return;
    say('info', `${model.name ?? model.id} has no effort "${options.effort}"; ${label} took "${state.thinkingLevel}".`);
    tell({ type: 'options', effort: state.thinkingLevel });
  }
  /** Which chat and model it is. */
  function announce(answers = model && nameOf(model)): void {
    if (!session?.isKept || !answers) return;
    const now = `${session.id} ${answers}`;
    if (now !== announced) tell({ type: 'identity', agentSession: session.id, model: answers });
    announced = now;
  }
  /** OMP may have gone on in another file or with another model: the next process of this chat has to go on there. */
  async function look(): Promise<void> {
    const state = await link?.ask({ type: 'get_state' }, setupLimit).catch(() => null);
    // One in which nothing was said has no file.
    if (!state?.messageCount) return;
    session = { id: state.sessionId, file: state.sessionFile, isKept: true };
    model = state.model;
    announce();
  }

  const outgoing = (message: Outgoing) => {
    const body = bodyOf(message, model?.input?.includes('image') === true);
    // OMP itself reads each file that is named behind "@", of this computer. A sign nobody sees before it makes it a word like any other.
    return start.handsOff ? { ...body, message: body.message.replaceAll('@', '\u2060@') } : body;
  };

  async function compact(to: OmpLink, keep?: string): Promise<void> {
    folding = true;
    try {
      await to.ask({ type: 'compact', ...(keep && { customInstructions: keep }) });
    } finally {
      folding = false;
    }
  }

  link = await launch();
  isOpen = true;

  const agent: Required<Omit<LiveAgent, 'now' | 'stopBackground' | 'printed' | 'cap' | 'forget'>> = {
    async send(message) {
      // What can be refused is refused now, not when its turn comes.
      outgoing(message);
      const takeUp = line.hold(message.id);
      returned.delete(message.id);
      await line.hand(async (stillWanted) => {
        takeUp();
        // A turn that OMP began by itself.
        while (course.turnId) await turnOver.promise;
        const to = await ready();
        const body = outgoing(message);
        stillWanted();
        turnOver = Promise.withResolvers();
        const until = turnOver.promise.then(look);
        // As a prompt OMP would answer at once and compact beside it.
        const [isCompact, keep] = /^\/compact(?:\s+([^]*))?$/.exec(body.message.trim()) ?? [];
        if (isCompact) {
          tell(...beginTurn(course, message));
          // The person hears it in the turn that is theirs.
          void compact(to, keep).catch((error: Error) => { if (course.turnId && !course.stopping) say('info', error.message); }).then(() => { if (course.turnId) over(endTurn(course, course.stopping ? 'stopped' : 'done')); });
          return { until };
        }
        // OMP says that it has a command when the command is over, and what is told before it is not carried out.
        const isOwn = isCommand(body.message);
        const ahead = isOwn ? null : words.ahead(body.message);
        if (ahead) body.message = ahead.message;
        else {
          words.leftOut();
          tell(...beginTurn(course, message));
        }
        early = [];
        const id = (promptId = newId());
        try {
          prompting = to.ask({ type: 'prompt', id, ...body }, isOwn ? undefined : setupLimit, (data) => {
            if (!isOwn) tell(...beginTurn(course, message));
            // A command that OMP carried out without its agent leaves no file of the chat.
            if (data?.agentInvoked !== false) {
              if (session) session.isKept = true;
              announce();
            }
            for (const record of early.splice(0)) hear(record);
            if (data?.agentInvoked === false && course.turnId) settle();
          });
          await prompting;
          ahead?.taken();
        } catch (error) {
          const { code = 'refused', message: text } = error as Error & { code?: string };
          // Its turn has begun, and says it; whoever sent the message must not hear it once more.
          if (isOwn) {
            finish('failed', { code, text });
            return { until };
          }
          // OMP may still have it, and begin when nobody expects it any more.
          if (code === 'no-answer') await to.kill();
          throw error;
        } finally {
          prompting = null;
        }
        return { until };
      }, ({ code = 'refused', message: text }) => {
        tell(...beginTurn(course, message), ...endTurn(course, 'failed', { code, text }));
      });
    },

    async steer(message) {
      const { turnId } = course;
      // A command would act in the middle of the turn.
      if (!link || !turnId || course.stopping || isCommand(message.text.trimStart())) throw trouble('no-turn', 'No turn runs that could take this in');
      const steered = { message, body: outgoing(message) };
      returned.delete(message.id);
      course.steered.push(steered);
      const id = newId();
      try {
        await link.ask({ type: 'prompt', id, ...steered.body, streamingBehavior: 'steer' }, setupLimit, () => {
          if (course.steered.includes(steered)) return;
          returned.delete(message.id);
          // The turn was over on the way: the message waits in the one that runs now, or has begun its own.
          if (course.turnId) return void course.steered.push(steered);
          turnOver = Promise.withResolvers();
          promptId = id;
          tell(...beginTurn(course, message));
        });
      } catch (error) {
        // Without an answer it may still arrive; sent again it would be carried out twice.
        if ((error as { code?: string }).code === 'no-answer') return;
        course.steered = course.steered.filter((one) => one !== steered);
        throw error;
      }
    },

    async takeBack(messageId) {
      if (line.takeBack(messageId)) return true;
      const steered = course.steered.find(({ message }) => message?.id === messageId);
      if (!link || !steered) return returned.delete(messageId);
      const { removed } = await link.ask({ type: 'remove_queued_message', message: steered.body.message, queue: 'steering' }, setupLimit);
      if (removed) course.steered = course.steered.filter((one) => one !== steered);
      return removed || returned.delete(messageId);
    },

    async stop() {
      line.stop();
      // A message on its way is taken or refused first; what is not a turn yet cannot be ended.
      if (!course.turnId) await prompting?.catch(() => {});
      if (!link || (!course.turnId && !folding) || course.stopping) return;
      const to = link;
      const isOver = course.turnId ? turnOver.promise : line.over();
      course.stopping = course.turnId !== null;
      // OMP takes no other command before it has compacted.
      if (folding) return void (aborting = to.end());
      const timer = setTimeout(() => void to.kill(), stopLimit);
      void Promise.race([isOver, to.gone]).then(() => clearTimeout(timer));
      // With a plain `abort` OMP would go on with what waits in its queue.
      const stopped = to.ask({ type: 'abort_and_restore_queue' }, stopLimit).catch(() => {});
      asking.stop();
      aborting = stopped.then(async () => {
        const state = await to.ask({ type: 'get_state' }, stopLimit).catch(() => null);
        // Such a job ends only with OMP. The next message goes to a new one.
        if (state?.hasPendingAsyncWork && course.stopping) await to.end();
      });
      await stopped;
    },

    async answer(askId, answer) { asking.answer(askId, answer); },

    async change(change) {
      if (change.permission) {
        checkPermission(change.permission);
        options.permission = change.permission;
        // One that was started to ask nothing cannot begin to; the other way round we say yes from now on.
        if (course.turnId && mode === modeOf('free') && change.permission !== 'free') say('warning', `${label} works in its mode "${mode}" until the next message.`);
      }
      if (change.model === undefined && change.effort === undefined) return;
      const next = { model: options.model, effort: options.effort, ...change };
      if (!link) return void Object.assign(options, { model: next.model, effort: next.effort });
      const standard = next.model === null || next.effort === null ? (await askOmp(omp, environment)).standard : null;
      const name = next.model ?? standard?.model;
      if (change.model !== undefined && name) await link.ask({ type: 'set_model', ...partsOf(name) }, setupLimit).catch((error: Error) => { throw modelGone(error); });
      options.model = next.model;
      const level = next.effort ?? standard?.effort;
      if (level) await link.ask({ type: 'set_thinking_level', level }, setupLimit);
      options.effort = next.effort;
      setModel(await link.ask({ type: 'get_state' }, setupLimit));
      announce();
    },

    fold: (keep) => line.hand(async (stillWanted) => {
      const to = await ready();
      stillWanted();
      await compact(to, keep);
    }, (error) => say('warning', error.message)),

    close() {
      if (closing) return closing;
      const to = link;
      if (course.turnId) to?.tell({ type: 'abort_and_restore_queue' });
      finish('stopped');
      link = null;
      closing = (async () => { await to?.end(); })();
      return closing;
    },
  };
  return agent;
}

function checkPermission(permission: Permission): void {
  if (!permissions.includes(permission)) throw trouble('no-such-permission', `${label} cannot work with the chosen permission`);
}
