import { existsSync, readFileSync, rmSync } from 'node:fs';
import path from 'node:path';

import type { AgentOptions, Outgoing, Permission, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent, Answer } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { bringsOf, leftOut, mayLoad } from '../brings.ts';
import { wantsClosed } from '../closed.ts';
import { fenceWith, inFence, withFence } from '../fence.ts';
import type { LiveAgent } from '../contract.ts';
import { pictureOf } from '../pictures.ts';
import { textOf } from '../planned.ts';
import { actOf } from './acts.ts';
import { dialogAsk, permissionAsk, reply } from './asks.ts';
import { beginTurn, callToAsk, endTurn, newCourse, read } from './events.ts';
import { homeOf, usablePi } from './find.ts';
import { gateName } from './gate.ts';
import { mayGo, type Where } from './judge.ts';
import { lastWords, startPi, trouble, type Link } from './link.ts';
import { askPi, fetchCatalogue, nameOf, type PiModel } from './models.ts';
import { ownDataOf } from './own.ts';
import { piPlaces } from './places.ts';
import { checkFolder, fileOfSession, untrustedParts } from './session.ts';
import type { JsonRecord } from './wire.ts';

export const permissions: readonly Permission[] = ['ask', 'edits', 'free'];

const setupLimit = 30_000;
const stopLimit = 10_000;
const gateFile = path.join(import.meta.dirname, 'gate.ts');

type Dialog = { request: Record<string, any>; answered(answer: Answer | null): void };

/** Skills that Pi does not list itself, in the way it lists its own. */
function asWords(skills: StartInput['skills']): string {
  if (skills.length === 0) return '';
  const lines = skills.map(({ id, folder }) => {
    const file = path.join(folder, 'SKILL.md');
    // On its line, in quotes, or folded over the lines below.
    const [, words = ''] = (existsSync(file) && /^description:(?:[ \t]*[>|][+-]?(?=\r?\n))?(.*(?:\r?\n[ \t]+.*)*)/m.exec(readFileSync(file, 'utf8'))) || [];
    const description = words.replace(/\s+/g, ' ').trim().replace(/^(['"])(.*)\1$/, '$2');
    return `- ${id} (${file})${description ? `: ${description}` : ''}`;
  });
  return `More skills for some kinds of work. Before such work, read the file of the one that fits:\n${lines.join('\n')}`;
}

export async function open(start: StartInput, pass: (event: AgentEvent) => void): Promise<LiveAgent> {
  const environment: NodeJS.ProcessEnv = { ...process.env, ...start.environment };
  const options: AgentOptions = { ...start.options };
  checkPermission(options.permission);
  if (!existsSync(start.folder)) throw trouble('no-folder', `There is no folder ${start.folder}`);
  const pi = await usablePi(environment);

  const home = homeOf(environment);
  const where: Where = { folder: start.folder, moreFolders: start.moreFolders, skills: [...start.skills, ...(start.begunWith?.skills ?? [])].map((skill) => skill.folder), home, goalTools: start.tools !== null };
  const desk = { folder: start.folder, home, textOf };
  const course = newCourse(newId, desk);
  const dialogs = new Map<string, Dialog>();

  let link: Link | null = null;
  let session: { file: string; id: string } | null = null;
  let model: PiModel | null = null;
  let announced = '';
  let hasGate = false;
  let isOpen = false;
  let trustSaid = false;
  /** Commands of extensions: Pi answers such a prompt only when the command is over. */
  let commands = new Set<string>();
  let closing: Promise<void> | null = null;
  /** The last rows that were told, of all and of the main thread, and what of it Pi's file knows. */
  const rows = { seen: new Set<string>(), last: '', main: '', marked: '' };
  /** Messages that wait for their turn, or were stopped before it. The same message may come again, so each sending is marked by itself. */
  const held = new Map<string, { isBack: boolean }>();
  /** Steered messages that Pi never read. */
  const returned = new Set<string>();

  const tell = (...events: AgentEvent[]) => {
    if (closing) return;
    for (const event of events) {
      // A summary leaves them out. After this process the core sees to it (`prefaceTold`).
      if (event.type === 'folded') told ||= newer;
      if ('itemId' in event && event.itemId && event.type !== 'ask' && !rows.seen.has(event.itemId)) {
        rows.seen.add(event.itemId);
        rows.last = event.itemId;
        if (!('parent' in event && event.parent)) rows.main = event.itemId;
      }
      pass(event);
    }
  };
  const say = (level: 'info' | 'warning', text: string) => tell({ type: 'said', itemId: newId(), level, text });

  // One thing after another: turns, and folding. `stops` tells who was already waiting when a person said stop.
  let line: Promise<void> = Promise.resolve();
  /** Work that waits or is on its way to Pi. A turn that runs is not among it any more. */
  let pending = 0;
  let stops = 0;
  let turnOver = Promise.withResolvers<void>();
  let aborting: Promise<unknown> = Promise.resolve();
  let prompting: Promise<unknown> | null = null;
  let folding = false;
  /** Pi is given these with each process, and they stand before all else: others would throw the prompt cache away. */
  const standing = start.begunWith ?? start;
  /** So what is new goes into the session. */
  const newer = [start.preface !== standing.preface && start.preface, asWords(start.skills.filter(({ id }) => !standing.skills.some((skill) => skill.id === id)))].filter(Boolean).join('\n\n');
  let told = [start.prefaceTold === false && newer, start.told].filter(Boolean).join('\n\n') || undefined;
  /** Pi works, also when an extension and not a person began it. */
  let running = false;

  /** Runs `work` when everything before it is over. The line goes on once `until` is done as well, which the caller does not wait for. */
  const inLine = async (work: (stillWanted: () => void) => Promise<{ until: Promise<void> } | void>): Promise<void> => {
    const before = line;
    const mine = Promise.withResolvers<void>();
    line = mine.promise;
    pending++;
    const known = stops;
    const stillWanted = () => {
      if (closing) throw trouble('closed', 'The chat is closed, nothing was sent');
      if (stops !== known) throw trouble('stopped', 'Stopped before Pi had it, nothing was sent');
    };
    let until: Promise<void> | undefined;
    try {
      await before;
      stillWanted();
      until = (await work(stillWanted))?.until;
    } finally {
      pending--;
      void Promise.resolve(until).then(() => aborting).then(() => mine.resolve());
    }
  };
  /**
   * Work that has to wait is ours from now on, and the caller goes on: whoever hands out the commands one by one could not steer or stop
   * otherwise. What goes wrong later is told by `late`; what a person stopped, closed or took back is no fault.
   */
  const hand = async (work: Parameters<typeof inLine>[0], late: (error: Error & { code?: string }) => void): Promise<void> => {
    const mustWait = pending > 0 || course.turnId !== null;
    const done = inLine(work);
    if (!mustWait) return done;
    void done.catch((error) => { if (!['stopped', 'closed', 'taken-back'].includes(error.code)) late(error); });
  };

  const giveBack = () => {
    for (const { message } of course.steered.splice(0)) if (message) returned.add(message.id);
  };
  /** Notes in Pi's file how far the rows go, so that the chat can be cut here later, also by another process. */
  const mark = async () => {
    if (!link || !hasGate || rows.last === rows.marked) return;
    const { last, main } = rows;
    await link.ask({ type: 'prompt', message: `/${gateName} ${JSON.stringify({ upTo: [last, main] })}` }, setupLimit).then(() => { rows.marked = last; }, () => {});
  };

  const noted = new Set<unknown>();
  const hear = (record: JsonRecord) => {
    if (record.type === 'extension_ui_request') return onDialog(record);
    if (record.type === 'agent_start') {
      running = true;
      if (!course.turnId) turnOver = Promise.withResolvers();
    }
    tell(...read(course, record));
    if (record.type === 'tool_execution_update' && !noted.has(record.toolCallId)) {
      noted.add(record.toolCallId);
      link?.noteCommands(true);
    }
    if (record.type === 'tool_execution_end' && !course.calls.length) {
      noted.clear();
      link?.noteCommands(false);
    }
    if (record.type === 'agent_settled') {
      running = false;
      // What Pi did not read in this turn would slip into the next.
      if (course.steered.length && link) aborting = link.ask({ type: 'clear_queue' }, stopLimit).catch(() => {});
      giveBack();
      turnOver.resolve();
    }
  };

  function onDialog(request: Record<string, any>): void {
    if (request.method === 'setStatus' && request.statusKey === gateName) {
      const left = request.statusText === 'untrusted' && !trustSaid ? untrustedParts(start.folder) : [];
      if (left.length) say('info', leftOut('Pi', left));
      trustSaid ||= left.length > 0;
      return;
    }
    if (request.method === 'notify') return say(request.notifyType === 'warning' || request.notifyType === 'error' ? 'warning' : 'info', String(request.message));
    if (request.method === 'confirm' && request.title === gateName) return onGate(request);
    const ask = dialogAsk(request);
    if (!ask) return;
    if (!isOpen) {
      // Nobody can answer yet, and Pi would wait for it before it answers us.
      say('info', `An extension of Pi asked something while it started and got no answer: ${request.title}`);
      return link?.tell(reply(request, null));
    }
    const askId = newId();
    const timer = request.timeout > 0 ? setTimeout(() => {
      if (dialogs.delete(askId)) { course.asks.delete(askId); tell({ type: 'ask-over', askId, answer: null }); }
    }, request.timeout) : undefined;
    course.asks.add(askId);
    dialogs.set(askId, { request, answered: (answer) => { clearTimeout(timer); link?.tell(reply(request, answer)); } });
    tell({ type: 'ask', askId, ask });
  }

  function onGate(request: Record<string, any>): void {
    const confirm = (confirmed: boolean) => link?.tell({ type: 'extension_ui_response', id: request.id, confirmed });
    let question: { toolCallId: string; toolName: string; input: unknown };
    try {
      question = JSON.parse(request.message);
    } catch {
      return confirm(false);
    }
    const call = callToAsk(course, question.toolCallId);
    if (call) call.asked = true;
    // Pi has no place for a reason, so it hears that of a no.
    if (wantsClosed(start.closed ?? [], actOf(question.toolName, question.input, desk), { folder: start.folder, home, permission: options.permission })) {
      if (call) call.refused = true;
      return confirm(false);
    }
    if (mayGo(options.permission, question.toolName, question.input, where)) return confirm(true);
    // Without a row the person would not see what they allow.
    if (!call || course.stopping) return confirm(false);
    const askId = newId();
    course.asks.add(askId);
    dialogs.set(askId, {
      request,
      answered(answer) {
        const goes = answer?.kind === 'choice' && answer.choiceId === 'yes';
        call.refused = answer !== null && !goes;
        const note = answer?.kind === 'choice' ? answer.note?.trim() : undefined;
        if (!note || !link) return confirm(goes);
        // Pi has no place for a reason. As a steered message the model reads it right behind the answer, if Pi has it before the answer.
        const steered = { message: null, body: { message: note } };
        course.steered.push(steered);
        link.ask({ type: 'steer', ...steered.body }, setupLimit)
          .catch(() => { course.steered = course.steered.filter((one) => one !== steered); })
          .finally(() => confirm(goes));
      },
    });
    tell({ type: 'ask', askId, itemId: call.itemId, ask: permissionAsk(call.act, question.input) });
  }

  /** Ends the questions nobody can answer any more. The events for it come from `endTurn`. */
  const dropDialogs = () => {
    for (const { answered } of dialogs.values()) answered(null);
    dialogs.clear();
  };
  const finish = (how: 'stopped' | 'failed', error?: { code: string; text: string }) => {
    dropDialogs();
    giveBack();
    tell(...endTurn(course, how, error));
    turnOver.resolve();
  };

  /** Starts Pi and makes sure that it is what was asked for: Pi replaces a lost chat, an unknown model or an effort without a word. */
  async function launch(mayFetch = true): Promise<Link> {
    if (closing) throw trouble('closed', 'The chat is closed, nothing was sent');
    running = false;
    const from = session ?? (start.resume && { id: start.resume.agentSession, file: fileOfSession(start.resume.agentSession, start.folder, environment) });
    const asNew = !session && start.resume?.asNew === true;
    if (from && !asNew) checkFolder(from.file, start.folder);
    // Said both ways: else a trust that was given in Pi's own program would count, for whatever the folder brings today.
    const args = ['-e', gateFile, mayLoad(bringsOf(piPlaces, start.folder, { home, environment }), start.agreed) ? '--approve' : '--no-approve'];
    if (from) args.push(asNew ? '--fork' : '--session', from.file);
    if (options.model) args.push('--model', options.model);
    if (options.effort) args.push('--thinking', options.effort);
    for (const skill of standing.skills) args.push('--skill', skill.folder);
    if (standing.preface) args.push('--append-system-prompt', standing.preface);

    args.push(...(start.moreArgs ?? []));
    const fence = options.permission === 'fenced' ? fenceWith(start, ownDataOf(environment)) : undefined;
    const next = startPi({ path: pi, args, folder: start.folder, environment: fence ? inFence(fence, environment) : environment, fence, hear });
    link = next;
    void next.gone.then(() => {
      if (link !== next) return;
      link = null;
      if (course.stopping) finish('stopped');
      else finish('failed', { code: 'ended', text: `Pi ended before the turn was finished${lastWords(next.printed())}` });
    });
    // Files that Pi has made for this start. Those that do not become the chat are nobody's, and would stand among the chats begun in Pi.
    const made = new Set<string>();
    const clear = () => { for (const file of made) if (file !== from?.file) rmSync(file, { force: true }); };
    try {
      if (asNew) made.add((await next.ask({ type: 'get_state' }, setupLimit)).sessionFile);
      const upTo = session ? undefined : start.resume?.upTo;
      const isCut = upTo !== undefined && (await cutBack(next, upTo));
      const [state, listed, known] = await Promise.all([
        next.ask({ type: 'get_state' }, setupLimit), next.ask({ type: 'get_available_models' }, setupLimit), next.ask({ type: 'get_commands' }, setupLimit),
      ]);
      if (asNew || isCut) made.add(state.sessionFile);
      const models: PiModel[] = listed.models;
      if (!models.length) throw trouble('signed-out', 'Pi is not signed in to any provider, nothing was sent. Run `pi auth login <provider>`, or `pi` and then /login.');
      if (!state.sessionId || (from && (state.sessionId === from.id) === (asNew || isCut))) throw trouble('session-gone', 'Pi began another chat instead of this one, nothing was sent');
      commands = new Set(known.commands.filter((command: any) => command.source === 'extension').map((command: any) => command.name));
      hasGate = known.commands.some((command: any) => command.name === gateName && command.sourceInfo?.path === gateFile);
      if (!hasGate && options.permission !== 'free') throw trouble('no-gate', `Pi did not load what asks before a tool runs, nothing was sent. ${next.printed()}`);
      if (options.model && (nameOf(state.model) !== options.model || !models.some((one) => nameOf(one) === options.model))) {
        if (!mayFetch) throw trouble('model-gone', `Pi does not know the model ${options.model}, nothing was sent. Run \`pi update --models\`, or choose another model.`);
        link = null;
        await next.end();
        clear();
        await fetchCatalogue(pi, environment);
        return await launch(false);
      }
      const restored = /^.*could not restore model.*$/im.exec(next.printed());
      if (!options.model && restored) say('warning', restored[0]);
      session = { id: state.sessionId, file: state.sessionFile };
      made.delete(session.file);
      clear();
      setModel(state);
      return next;
    } catch (error) {
      if (link === next) link = null;
      await next.end();
      clear();
      const { code, message } = error as Error & { code?: string };
      throw code === 'ended' || code === 'no-answer' ? trouble('does-not-start', `${message.replace(/\.$/, '')}. Nothing was sent.`) : error;
    }
  }

  function setModel(state: { model: PiModel; thinkingLevel: string }): void {
    model = state.model;
    course.contextSize = model.contextWindow ?? 0;
    if (!options.effort || state.thinkingLevel === options.effort) return;
    say('info', `${model.name ?? model.id} has no effort "${options.effort}"; Pi took "${state.thinkingLevel}".`);
    tell({ type: 'options', effort: state.thinkingLevel });
  }
  /** Which chat and model it is. A new chat is nobody's before Pi has taken its first message. */
  function announce(): void {
    if (!session || !model) return;
    const now = `${session.id} ${nameOf(model)}`;
    if (now !== announced) tell({ type: 'identity', agentSession: session.id, model: nameOf(model) });
    announced = now;
  }

  function outgoing({ text, files }: Outgoing): { message: string; images?: object[] } {
    const all = files.map((file) => ({ file, picture: model?.input?.includes('image') ? pictureOf(file) : null }));
    const shown = all.flatMap(({ picture }) => (picture ? [picture] : []));
    const named = all.filter(({ picture }) => !picture).map(({ file }) => file);
    const message = named.length ? `${text}\n\nFiles that go with this message:\n${named.map((file) => file.path).join('\n')}`.trim() : text;
    // Pi would start a turn for nothing at all.
    if (!message.trim() && !shown.length) throw trouble('empty', 'The message is empty, nothing was sent');
    return { message, ...(shown.length && { images: shown.map(({ mime, bytes }) => ({ type: 'image', data: bytes.toString('base64'), mimeType: mime })) }) };
  }

  link = await launch();
  isOpen = true;

  const agent: Required<Omit<LiveAgent, 'now' | 'stopBackground' | 'cap' | 'forget'>> = {
    async send(message) {
      // What can be refused is refused now, not when its turn comes.
      outgoing(message);
      const sending = { isBack: false };
      held.set(message.id, sending);
      returned.delete(message.id);
      await hand(async (stillWanted) => {
        if (held.get(message.id) === sending) held.delete(message.id);
        if (sending.isBack) throw trouble('taken-back', 'The message was taken back, nothing was sent');
        // A turn that an extension began.
        while (course.turnId) await turnOver.promise;
        const to = link ?? (await launch());
        const body = outgoing(message);
        await mark();
        stillWanted();
        turnOver = Promise.withResolvers();
        const isCommand = body.message.startsWith('/') && commands.has(body.message.slice(1).split(/\s/)[0]!);
        if (isCommand) tell(...beginTurn(course, message));
        // Into the session, not beside it as the preface: Pi takes up what was said, but not what it was started with.
        else if (told) body.message = `${told}\n\n${body.message}`;
        try {
          prompting = to.ask({ type: 'prompt', ...body }, isCommand ? undefined : setupLimit, (data) => {
            if (!isCommand) tell(...beginTurn(course, message));
            announce();
            // An extension took it. Unless it began work itself, Pi will not say that anything is over.
            if (data?.disposition !== 'handled' || running) return;
            tell(...endTurn(course, course.stopping ? 'stopped' : 'done'));
            turnOver.resolve();
          });
          await prompting;
          if (!isCommand) told = undefined;
        } catch (error) {
          if (isCommand) finish('failed', { code: 'refused', text: (error as Error).message });
          // Pi may still have it, and begin when nobody expects it any more.
          if ((error as { code?: string }).code === 'no-answer') await to.kill();
          throw error;
        } finally {
          prompting = null;
        }
        // The command of an extension may have set Pi to work, which shows only in what Pi says next: the message behind it has to wait then.
        const settle = async () => { await to.ask({ type: 'get_state' }, setupLimit).catch(() => {}); };
        return { until: turnOver.promise.then(isCommand ? settle : mark) };
      }, ({ code = 'refused', message: text }) => {
        tell(...beginTurn(course, message), ...endTurn(course, 'failed', { code, text }));
      });
    },

    async steer(message) {
      const { turnId } = course;
      if (!link || !turnId || course.stopping) throw trouble('no-turn', 'No turn runs that could take this in');
      const to = link;
      const steered = { message, body: outgoing(message) };
      returned.delete(message.id);
      course.steered.push(steered);
      const forget = () => { course.steered = course.steered.filter((one) => one !== steered); };
      try {
        const { disposition } = await to.ask({ type: 'steer', ...steered.body }, setupLimit);
        if (disposition === 'handled') forget();
      } catch (error) {
        // Without an answer it may still arrive; sent again it would be carried out twice.
        if ((error as { code?: string }).code === 'no-answer') return;
        forget();
        throw error;
      }
      if (course.turnId !== turnId || course.stopping) {
        await to.ask({ type: 'clear_queue' }, setupLimit).catch(() => {});
        throw trouble('no-turn', 'The turn was over before Pi had read this');
      }
    },

    async takeBack(messageId) {
      // Taken back while it waits, or stopped before its turn: Pi never had it.
      const waits = held.get(messageId);
      if (waits) {
        waits.isBack = true;
        return held.delete(messageId);
      }
      if (link && course.steered.some(({ message }) => message?.id === messageId)) {
        // Pi gives back its whole queue. What it had read by then is no longer among the steered; the others go in again.
        const to = link;
        await to.ask({ type: 'clear_queue' }, setupLimit);
        const isUnread = course.steered.some(({ message }) => message?.id === messageId);
        course.steered = course.steered.filter(({ message }) => message?.id !== messageId);
        for (const { body } of course.steered) await to.ask({ type: 'steer', ...body }, setupLimit);
        return isUnread || returned.delete(messageId);
      }
      return returned.delete(messageId);
    },

    async stop() {
      stops++;
      // A message on its way is taken or refused first; what is not a turn yet cannot be ended.
      if (!course.turnId) await prompting?.catch(() => {});
      if (!link || (!course.turnId && !folding) || course.stopping) return;
      const to = link;
      const over = course.turnId ? turnOver.promise : line;
      course.stopping = course.turnId !== null;
      const timer = setTimeout(() => void to.kill(), stopLimit);
      void Promise.race([over, to.gone]).then(() => clearTimeout(timer));
      // Pi goes on with what waits in its queue unless that is taken out first.
      const cleared = to.ask({ type: 'clear_queue' }, stopLimit).catch(() => {});
      aborting = to.ask({ type: 'abort' }, stopLimit).catch(() => {});
      for (const [askId, { answered }] of dialogs) {
        answered(null);
        course.asks.delete(askId);
        tell({ type: 'ask-over', askId, answer: null });
      }
      dialogs.clear();
      await cleared;
    },

    async answer(askId, answer) {
      const dialog = dialogs.get(askId);
      if (!dialog) throw trouble('ask-gone', 'This question is over');
      dialogs.delete(askId);
      course.asks.delete(askId);
      tell({ type: 'ask-over', askId, answer });
      dialog.answered(answer);
    },

    async change(wanted) {
      if (wanted.permission) {
        checkPermission(wanted.permission);
        if ((wanted.permission === 'fenced') !== (options.permission === 'fenced')) throw trouble('no-such-permission', 'A fence stands around a process from its beginning to its end');
        if (wanted.permission !== 'free' && !hasGate) throw trouble('no-gate', 'Pi did not load what asks before a tool runs; begin the chat anew');
        options.permission = wanted.permission;
      }
      if (wanted.model === undefined && wanted.effort === undefined) return;
      const next = { model: options.model, effort: options.effort, ...wanted };
      if (link) {
        const standard = next.model === null || next.effort === null ? (await askPi(pi, environment)).standard : null;
        const name = next.model ?? standard?.model;
        if (wanted.model !== undefined && name) {
          const at = name.indexOf('/');
          await link.ask({ type: 'set_model', provider: name.slice(0, at), modelId: name.slice(at + 1) }, setupLimit).catch((error: Error) => {
            throw trouble('model-gone', `${error.message}. Run \`pi update --models\`, or choose another model.`);
          });
        }
        options.model = next.model;
        const level = next.effort ?? standard?.effort;
        if (level) await link.ask({ type: 'set_thinking_level', level }, setupLimit);
        options.effort = next.effort;
        setModel(await link.ask({ type: 'get_state' }, setupLimit));
        if (announced) announce();
      } else Object.assign(options, next);
    },

    fold: (keep) => hand(async (stillWanted) => {
      const to = link ?? (await launch());
      stillWanted();
      folding = true;
      try {
        await to.ask({ type: 'compact', ...(keep && { customInstructions: keep }) });
      } finally {
        folding = false;
      }
    }, (error) => say('warning', error.message)),

    close() {
      if (closing) return closing;
      const to = link;
      const inTurn = course.turnId !== null;
      if (inTurn && to) {
        to.tell({ type: 'clear_queue' });
        to.tell({ type: 'abort' });
      }
      finish('stopped');
      link = null;
      closing = (async () => { await to?.end(); })();
      return closing;
    },
  };
  return agent;
}

/** Cuts the chat behind the row `upTo`, into a new session; Pi leaves the old one as it is. False: nothing stands behind that row. */
async function cutBack(link: Link, upTo: string): Promise<boolean> {
  const { entries, leafId } = await link.ask({ type: 'get_entries' }, setupLimit);
  const byId = new Map<string, any>(entries.map((entry: any) => [entry.id, entry]));
  // From the end to the row: the person's message behind it is the last one seen on the way.
  let behind: string | null = null;
  for (let entry = byId.get(leafId); entry; entry = byId.get(entry.parentId)) {
    byId.delete(entry.id);
    if (entry.type === 'custom' && entry.customType === gateName && entry.data?.upTo?.includes(upTo)) {
      if (!behind) return false;
      const { cancelled } = await link.ask({ type: 'fork', entryId: behind }, setupLimit);
      if (!cancelled) return true;
      break;
    }
    if (entry.type === 'message' && entry.message?.role === 'user') behind = entry.id;
  }
  throw trouble('cannot-cut', 'Pi cannot cut the chat at this row, nothing was sent');
}

function checkPermission(permission: Permission): void {
  if (!withFence(permissions, 'ours').includes(permission)) throw trouble('no-such-permission', 'Pi cannot work with the chosen permission');
}
