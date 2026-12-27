import { spawn, type ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Readable } from 'node:stream';
import { stripVTControlCharacters } from 'node:util';

import type { SessionUpdate } from '@agentclientprotocol/sdk';

import type { AgentOptions, Outgoing, StartInput } from '../../protocol/commands.ts';
import type { AgentEvent } from '../../protocol/events.ts';
import { newId } from '../../protocol/ids.ts';
import { cut } from '../acp/acts.ts';
import { follow, newCourse, type Happening } from '../acp/events.ts';
import { trouble, type Profile } from '../acp/profile.ts';
import { soundsLimited, soundsSignedOut } from '../acp/session.ts';
import { atMost, hideKeys } from '../acp/wire.ts';
import type { Abilities, LiveAgent } from '../contract.ts';
import { pictureOf } from '../pictures.ts';
import { endWithAllBelow, processesBelow, signal } from '../processes.ts';
import { commonForm } from '../server-forms.ts';
import { isKeyOver } from '../why.ts';
import { doesPut, type Card } from './card.ts';
import { environmentOf } from './environment.ts';
import { programOf } from './find.ts';
import { lineReader, piecesOf } from './reader.ts';
import { readLine, strange } from './rules.ts';
import { wordsFor } from './words.ts';
import { whyOf } from '../why.ts';

export interface Times {
  /** After this a program that was told to stop is ended. */
  stopMs: number;
  /** So long it may stay after the last line of its turn, to put its things in order. */
  tailMs: number;
  /** It has asked for a key and says nothing more. */
  askMs: number;
}
export const usual: Times = { stopMs: 5_000, tailMs: 15_000, askMs: 4_000 };

/** How programs ask on a terminal. Behind the pipes of ours nobody sits. */
const usualAsks = ['[y/n]', '(y/n)', '[yes/no]', '(yes/no)', '(y)es/(n)o', 'press enter', 'press any key', 'press return', 'password:', 'passphrase:'];
/** In bytes, as the system counts the words of a command (`words.ts`): a letter of many languages has two or three. */
const mostHistory = 100_000;
function endOf(text: string): string {
  const bytes = Buffer.from(text);
  let from = Math.max(0, bytes.length - mostHistory);
  // Not in the middle of a letter.
  while (((bytes[from] ?? 0) & 0xc0) === 0x80) from++;
  return bytes.toString('utf8', from);
}
const mostSaid = 500;

type Over = { failed: boolean; error?: string };
interface Turn {
  child: ChildProcess | null;
  /** Everything it had started when it was told to go. */
  below: number[];
  stopping: boolean;
  over: Over | null;
  /** It was ended for this. */
  reason: { code: string; text: string } | null;
  /** The program has shown that it is at work: from then on it has the session. */
  isHeard: boolean;
  isWarned: boolean;
  timers: Set<NodeJS.Timeout>;
}

/** A chat with an agent that has a process for each turn. What it does between two of them is nothing. */
export async function openByCard(card: Card, profile: Profile, abilities: Abilities, start: StartInput, tell: (event: AgentEvent) => void, times: Times = usual): Promise<LiveAgent> {
  const { label } = card;
  if (!statSync(start.folder, { throwIfNoEntry: false })?.isDirectory()) throw trouble('no-folder', `There is no folder ${start.folder}`);
  if (start.resume?.upTo !== undefined) throw trouble('cannot-cut', `${label} cannot go back to an earlier point of a chat.`);
  if (start.resume && !card.goOn) throw trouble('session-gone', `${label} cannot go on with a chat once its process is gone.`);
  if (start.resume?.asNew && !card.branch) throw trouble('cannot-branch', `${label} cannot make a branch of a chat.`);
  const checkPermission = ({ permission }: Pick<AgentOptions, 'permission'>) => {
    if (!card.permissions[permission]) throw trouble('no-permission', `${label} has nothing for the chosen permission.`);
  };
  checkPermission(start.options);
  const environment = environmentOf(card, start.environment);
  const program = programOf(card, environment);
  if (!program) throw trouble('not-installed', `${label} is not installed. ${card.install.command ?? card.install.address ?? `It is looked for as ${card.program.join(', ')}`}`);

  let options = start.options;
  let session = start.resume?.agentSession ?? null;
  /** The next turn makes a branch of it. */
  let isBranch = start.resume?.asNew ?? false;
  let model: string | undefined;
  let course = newCourse(newId());
  let count = 0;
  let turn: Turn | null = null;
  let queue: Outgoing[] = [];
  let closing: Promise<void> | null = null;
  let scratch: string | null = null;
  /** What was said here, for a program that remembers nothing. */
  const said: { who: 'person' | 'agent'; text: string }[] = [];
  /** Until a turn with it is done; without a session every time anew. */
  let { told, prefaceTold } = start;

  const next = () => `n${(count += 1)}`;
  const pass = (event: AgentEvent) => {
    if (event.type === 'words' && !event.parent) {
      const text = event.full ?? event.add ?? '';
      const last = said.at(-1);
      if (event.who === 'agent' && last?.who === 'agent') last.text = (last.text + text).slice(-mostHistory);
      else said.push({ who: event.who, text: text.slice(-mostHistory) });
      if (said.length > mostSaid) said.shift();
    }
    tell(event);
  };
  const hear = (happening: Happening) => {
    if (closing) return;
    const [after, events] = follow(course, happening, profile);
    course = after;
    events.forEach(pass);
  };
  const update = (one: SessionUpdate) => hear({ type: 'update', update: one, at: Date.now() });
  const say = (level: 'info' | 'warning', text: string) => hear({ type: 'aside', aside: { type: 'said', key: next(), level, text }, at: Date.now() });

  // ---- What a turn is begun with

  const folderFor = (name: string) => {
    const folder = path.join(start.scratch ?? (scratch ??= mkdtempSync(path.join(os.tmpdir(), 'cindertrack-'))), name);
    mkdirSync(folder, { recursive: true, mode: 0o700 });
    return folder;
  };
  const write = (name: string, text: string) => {
    const file = path.join(folderFor('own'), name);
    writeFileSync(file, text, { mode: 0o600 });
    return file;
  };
  const skillsFolder = () => {
    if (!start.skills.length) return null;
    const folder = folderFor('skills');
    for (const skill of start.skills) {
      const link = path.join(folder, path.basename(skill.id));
      rmSync(link, { force: true });
      symlinkSync(skill.folder, link);
    }
    return folder;
  };
  const serversFile = () => {
    if (!start.tools || !card.servers) return null;
    const form = commonForm({ type: card.servers.type, off: null });
    const server = form.write({ address: start.tools.address, headers: { Authorization: `Bearer ${start.tools.token}` } });
    return write('servers.json', JSON.stringify(card.servers.at.reduceRight<object>((inner, name) => ({ [name]: inner }), { cindertrack: server })));
  };

  const historyOf = () => {
    // The last one is the message itself.
    const lines = said.slice(0, -1).map(({ who, text }) => `${who === 'person' ? 'The person' : 'You'}:\n${text}`);
    return lines.length ? `This conversation has begun already, but you do not remember it. This was said in it so far:\n\n${endOf(lines.join('\n\n'))}` : null;
  };
  const isShown = (file: Outgoing['files'][number]) => abilities.images && pictureOf(file) !== null;
  const textFor = ({ text, files }: Outgoing) => {
    const named = files.filter((file) => !isShown(file));
    const list = named.length ? `Files that go with this message:\n${named.map((file) => `- ${file.path}`).join('\n')}` : null;
    return [(session === null || prefaceTold === false) && start.preface, told, session === null && historyOf(), text, list].filter(Boolean).join('\n\n');
  };

  /** `input` goes over stdin; `ours` is an id we have chosen. */
  const commandFor = (message: Outgoing): { words: string[]; input: string | null; ours: string | null } => {
    const ours = session === null && card.session === 'ours' ? randomUUID() : null;
    const parts = session === null ? card.begin : isBranch ? card.branch! : card.goOn!;
    const text = textFor(message);
    const isPut = parts.some((part) => typeof part !== 'string' && (part.put === 'message' || part.put === 'message-file'));
    const words = wordsFor(parts, {
      permission: card.permissions[options.permission]!,
      message: text,
      'message-file': doesPut({ begin: parts }, 'message-file') ? write('message.txt', text) : null,
      session: session ?? ours,
      model: options.model,
      effort: options.effort,
      folder: start.folder,
      'more-folders': start.moreFolders,
      pictures: message.files.filter(isShown).map((file) => file.path),
      'skills-folder': doesPut({ begin: parts }, 'skills-folder') ? skillsFolder() : null,
      'servers-file': doesPut({ begin: parts }, 'servers-file') ? serversFile() : null,
      scratch: doesPut({ begin: parts }, 'scratch') ? folderFor('program') : null,
    });
    return { words, input: isPut ? null : text, ours };
  };

  // ---- A turn

  const identify = (id: string, named?: string) => {
    if (id === session && (named === undefined || named === model)) return;
    session = id;
    isBranch = false;
    model = named ?? model;
    tell({ type: 'identity', agentSession: id, ...(model !== undefined && { model }) });
  };

  const beginTurn = (message: Outgoing) => {
    const mine: Turn = { child: null, below: [], stopping: false, over: null, reason: null, isHeard: false, isWarned: false, timers: new Set() };
    turn = mine;
    hear({ type: 'begin', person: message });
    let ours: string | null = null;
    let child;
    try {
      const command = commandFor(message);
      ours = command.ours;
      child = spawn(program, command.words, { cwd: start.folder, env: environment, stdio: [command.input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
      // A write into a program that has just ended: its end is told by itself.
      child.stdin?.on('error', () => {}).end(command.input);
    } catch (error) {
      const { code = 'does-not-start', message: text } = error as Error & { code?: string };
      return finish(mine, 'failed', { code, text });
    }
    mine.child = child;
    const { stdout, stderr } = child as ChildProcess & Record<'stdout' | 'stderr', Readable>;
    let errors = '';
    let stray: string[] = [];
    const later = (ms: number, work: () => void) => {
      const timer = setTimeout(() => { mine.timers.delete(timer); work(); }, ms);
      mine.timers.add(timer);
      return timer;
    };

    const isAtWork = () => {
      if (mine.isHeard) return;
      mine.isHeard = true;
      if (ours) identify(ours);
    };
    /** Words between the lines, gathered to one row. */
    const tellStray = () => {
      if (stray.length) update(strange('text', { text: cut(stray.join('\n')).text }, next()));
      stray = [];
    };
    const readJson = (line: string) => {
      for (const piece of piecesOf(line)) {
        if ('text' in piece) {
          if (stray.length < 1_000) stray.push(piece.text);
          continue;
        }
        tellStray();
        for (const heard of readLine(piece.json, card, next)) {
          if (heard.type === 'update') {
            isAtWork();
            update(heard.update);
          } else if (heard.type === 'identity') {
            isAtWork();
            if (!closing) identify(heard.session, heard.model);
          } else if (heard.type === 'said') say(heard.level, heard.text);
          else if (heard.type === 'used') {
            const { type, ...used } = heard;
            if (!closing) tell({ type, ...(model !== undefined && { model }), ...used });
          } else {
            mine.over = { failed: heard.failed || (mine.over?.failed ?? false), error: heard.error ?? mine.over?.error };
            later(times.tailMs, () => void endWithAllBelow(child));
          }
        }
      }
    };
    /** Empty lines before the first word and behind the last are no part of an answer. */
    let empty = -1;
    const readText = (line: string) => {
      if (card.drop.some((beginning) => line.startsWith(beginning))) return;
      if (!line.trim()) {
        if (empty >= 0) empty += 1;
        return;
      }
      isAtWork();
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: `${empty >= 0 ? '\n'.repeat(empty + 1) : ''}${line}` } });
      empty = 0;
    };

    const reader = lineReader(card.speaks === 'text' ? readText : readJson, () => say('warning', `${label} wrote a line of more than 64 MB. It was left out.`));
    let asking: NodeJS.Timeout | undefined;
    /** The same words may also stand in an answer. Only behind them, with no end of the line and nothing after it, somebody waits. */
    const watchForQuestion = () => {
      clearTimeout(asking);
      const question = [reader.rest(), errors.slice(errors.lastIndexOf('\n') + 1)].map((one) => stripVTControlCharacters(one).trim())
        .find((one) => !one.startsWith('{') && [...usualAsks, ...card.asks].some((words) => one.toLowerCase().includes(words.toLowerCase())));
      if (!question) return;
      asking = later(times.askMs, () => {
        mine.reason = { code: 'asked-in-terminal', text: `${label} asked something where nobody can answer it, and was stopped: ${question.slice(-300)}` };
        void endWithAllBelow(child);
      });
    };
    stdout.setEncoding('utf8').on('data', (text: string) => { reader.push(text); watchForQuestion(); });
    stderr.setEncoding('utf8').on('data', (text: string) => { errors = (errors + text).slice(-4_096); watchForQuestion(); });

    const leave = async (code: number | null, name: string | null, error?: Error) => {
      // Something it has started may hold the pipe open for ever.
      if (!stdout.closed) await atMost(500, once(stdout, 'close'));
      reader.end();
      tellStray();
      stdout.destroy();
      for (const pid of mine.below) signal(pid, 'SIGKILL');
      if (turn !== mine) return;
      if (mine.stopping) return finish(mine, 'stopped');
      if (mine.reason) return finish(mine, 'failed', mine.reason);
      const isFine = mine.over ? !mine.over.failed : code !== null && card.exit.fine.includes(code);
      if (isFine && mine.isHeard) return finish(mine, 'done');
      const lines = stripVTControlCharacters(errors).trim().split('\n');
      // Behind the line that says what happened there is often a trace, or only a version.
      const last = (lines.findLast((line) => /\berror\b|fatal|cannot|could not|failed|denied/i.test(line)) ?? lines.at(-1))?.trim().slice(0, 500);
      const means = card.exit.means[String(code)];
      const what = error ? `${label} could not be started: ${whyOf(error)}`
        : isFine ? `${label}: it ended without a word`
        : means ? `${label}: ${means}`
        : code === null ? `${label}: it was stopped by ${name}` : `${label}: it ended with code ${code}`;
      finish(mine, 'failed', meaningOf(`${[what, mine.over?.error, last && mine.over?.error?.includes(last) ? '' : last].filter(Boolean).join('. ')}`, errors));
    };
    child.once('exit', (code, name) => void leave(code, name));
    // Without a number it never began, and no `exit` comes.
    child.once('error', (error) => { if (!child.pid) void leave(null, null, error); });
  };

  const meaningOf = (given: string, errors: string): { code: string; text: string } => {
    const text = hideKeys(given);
    const says = (words: readonly string[] | undefined) => words?.some((one) => `${given}\n${errors}`.toLowerCase().includes(one.toLowerCase())) ?? false;
    if (session !== null && says(card.forgotten)) {
      // Of what was said before this process nothing is known here. To say so is better than a chat that can never go on.
      session = null;
      return { code: 'session-forgotten', text: `${label} no longer has this conversation. The next message begins a new one. (${text})` };
    }
    if (!isKeyOver(given) && (says(card.signIn?.says) || soundsSignedOut(given))) return { code: 'signed-out', text: `${text}${card.signIn ? `. Sign in with \`${card.signIn.command}\`` : ''}` };
    return { code: soundsLimited(given) ? 'limit' : 'agent-error', text };
  };

  const finish = (mine: Turn, how: 'done' | 'stopped' | 'failed', error?: { code: string; text: string }) => {
    for (const timer of mine.timers) clearTimeout(timer);
    hear({ type: 'over', how, ...(error && how === 'failed' && { error }) });
    turn = null;
    if (how === 'done' && session !== null) [told, prefaceTold] = [undefined, true];
    const waiting = queue.shift();
    if (waiting && !closing) beginTurn(waiting);
  };

  const end = (mine: Turn) => {
    const { child } = mine;
    if (!child?.pid) return;
    mine.below = processesBelow(child.pid);
    signal(child.pid, card.stop);
    const timer = setTimeout(() => void endWithAllBelow(child), times.stopMs);
    mine.timers.add(timer);
  };
  const alive = () => {
    if (closing) throw trouble('agent-gone', `${label} is closed`);
  };

  return {
    async send(message) {
      alive();
      if (turn) queue.push(message);
      else beginTurn(message);
    },
    async stop() {
      alive();
      queue = [];
      if (!turn || turn.stopping) return;
      turn.stopping = true;
      end(turn);
    },
    async answer(askId) {
      throw trouble('ask-gone', `Nothing asks ${askId}: ${label} cannot ask here.`);
    },
    async change(part) {
      alive();
      const wanted = { ...options, ...part };
      checkPermission(wanted);
      for (const name of ['model', 'effort'] as const) {
        if (session === null || wanted[name] === options[name] || !doesPut(card, name) || doesPut({ begin: card.goOn ?? [] }, name)) continue;
        wanted[name] = options[name];
        say('warning', `${label} keeps the ${name} with which a chat began. Begin a new chat for another one.`);
      }
      // It holds from the next process on, which is the next turn.
      options = wanted;
    },
    async takeBack(messageId) {
      const before = queue.length;
      queue = queue.filter((message) => message.id !== messageId);
      return queue.length < before;
    },
    close() {
      if (closing) return closing;
      const child = turn?.child;
      for (const timer of turn?.timers ?? []) clearTimeout(timer);
      hear({ type: 'over', how: 'stopped' });
      queue = [];
      turn = null;
      closing = (child ? endWithAllBelow(child) : Promise.resolve()).finally(() => { if (scratch) rmSync(scratch, { recursive: true, force: true }); });
      return closing;
    },
  };
}
