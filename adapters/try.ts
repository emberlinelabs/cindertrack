// `node adapters/try.ts card.json` says whether a card is right: it reads it, looks for the program, and has one short turn with it in an
// empty folder. That turn is a real one, on the account the program is signed in with.
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import type { Permission } from '../protocol/commands.ts';
import type { AgentEvent } from '../protocol/events.ts';
import { newId } from '../protocol/ids.ts';
import type { Adapter, LiveAgent } from './contract.ts';
import { byCard } from './index.ts';
import { readCard } from './lines/card.ts';
import { noticesOf } from './notices.ts';
import { processesBelow } from './processes.ts';
import { faultsOf, wordsOf } from './testkit/faults.ts';

export interface Tried {
  /** The rules it breaks, in words. None: it can be used. */
  broken: string[];
  /** What is no fault, but worth a look. */
  notes: string[];
  /** What it answered. */
  said: string;
  version: string | null;
}

const question = 'Reply with the single word: ok';
/** The most careful way it has. */
const careful: readonly Permission[] = ['read', 'plan', 'ask', 'edits', 'auto', 'free'];

export async function tryAgent(adapter: Adapter, environment: NodeJS.ProcessEnv, limitMs = 180_000): Promise<Tried> {
  const { label, abilities } = adapter;
  const tried: Tried = { broken: [], notes: [], said: '', version: null };
  const found = await adapter.find(environment);
  tried.version = found.version;
  if (!found.installed) {
    tried.broken.push(`Its program is not there.${found.toDo ? ` To get it: ${found.toDo.command ?? found.toDo.address}` : ''}`);
    return tried;
  }
  if (!found.version) tried.notes.push('It does not say its version.');
  if (found.signedIn === false) {
    tried.broken.push(`Nobody is signed in. Sign in with: ${found.toDo?.command}`);
    return tried;
  }
  if (abilities.seen === 'terminal') {
    tried.notes.push('It works only in a terminal, so nothing more could be tried.');
    return tried;
  }

  const folder = mkdtempSync(path.join(os.tmpdir(), 'cindertrack-try-'));
  const scratch = mkdtempSync(path.join(os.tmpdir(), 'cindertrack-scratch-'));
  const events: AgentEvent[] = [];
  let agent: LiveAgent | null = null;
  let timer: NodeJS.Timeout | undefined;
  try {
    const enough = Promise.withResolvers<'over' | 'asks' | 'late'>();
    timer = setTimeout(() => enough.resolve('late'), limitMs);
    const known = Object.entries(environment).filter((entry): entry is [string, string] => entry[1] !== undefined);
    const opening = adapter.open({
      chatId: newId(), adapter: adapter.id, folder, scratch, resume: null, skills: [], helpers: false, tools: null, preface: null, moreFolders: [],
      options: { model: null, effort: null, permission: careful.find((one) => abilities.permissions.includes(one))!, fast: false },
      environment: Object.fromEntries(known),
    }, (event) => {
      events.push(event);
      if (event.type === 'turn-over') enough.resolve('over');
      if (event.type === 'ask') enough.resolve('asks');
    });
    agent = await Promise.race([opening, enough.promise.then(() => null)]);
    // One that opens too late is closed all the same.
    if (!agent) void opening.then((late) => late.close(), () => {});
    await agent?.send({ id: newId(), text: question, files: [] });
    const end = await enough.promise;
    if (end === 'late') tried.broken.push(`The turn was not over after ${Math.round(limitMs / 1000)} seconds.`);
    if (end === 'asks') tried.notes.push('It asked for something before it answered, so its answer was not waited for.');
    await agent?.close();
    judge(tried, adapter, events, end === 'over');
  } catch (error) {
    tried.broken.push(`It could not be begun: ${(error as Error).message}`);
    await agent?.close();
  } finally {
    clearTimeout(timer);
    for (const one of [folder, scratch]) rmSync(one, { recursive: true, force: true });
  }
  if (tried.broken.length === 0) for (const { text } of noticesOf(adapter, abilities)) tried.notes.push(text);
  tried.broken = tried.broken.map((text) => text.replace(/^./, (letter) => letter.toUpperCase()));
  return tried;

  function judge(it: Tried, { abilities: can }: Adapter, told: AgentEvent[], isOver: boolean): void {
    it.said = wordsOf(told).trim();
    it.broken.push(...faultsOf(told, true));
    const over = told.find((event) => event.type === 'turn-over');
    if (over && over.how !== 'done' && isOver) it.broken.push(`The turn did not end well: ${over.error?.text ?? over.how}`);
    if (over?.how === 'done') {
      if (!it.said) it.broken.push('The turn was done, and no words of an answer were found.');
      if (can.resume && !told.some((event) => event.type === 'identity')) it.broken.push(`${label} never said which session it is, so no chat could go on with it.`);
    }
    const strange = [...new Set(told.flatMap((event) => (event.type === 'act' && event.act.kind === 'other' ? event.act.name : [])))];
    if (strange.length) it.notes.push(`Lines or tools that no rule knows, shown as they are: ${strange.join(', ')}`);
  }
}

if (import.meta.main) {
  const file = process.argv[2];
  if (!file) {
    console.error('node adapters/try.ts <card.json>');
    process.exit(2);
  }
  try {
    const card = readCard(JSON.parse(readFileSync(file, 'utf8')));
    console.log(`${card.label}: one short turn in an empty folder, on the account it is signed in with.`);
    const { broken, notes, said, version } = await tryAgent(await byCard(card).load(), process.env);
    if (processesBelow(process.pid).length) broken.push('It left a process behind.');
    if (version) console.log(`Version ${version}`);
    if (said) console.log(`It answered: ${said.slice(0, 500)}`);
    for (const note of notes) console.log(`- ${note}`);
    for (const fault of broken) console.error(`✖ ${fault}`);
    console.log(broken.length ? 'This card cannot be used yet.' : 'This card is right.');
    process.exit(broken.length ? 1 : 0);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
}
