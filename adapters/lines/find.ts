import { execFile } from 'node:child_process';

import { howToGet, lookFor } from '../acp/programs.ts';
import { trouble } from '../acp/profile.ts';
import type { Found, ModelChoice } from '../contract.ts';
import type { Card } from './card.ts';
import { environmentOf } from './environment.ts';

/** Where the program of a card is; null: nowhere. */
export function programOf(card: Pick<Card, 'program'>, environment: NodeJS.ProcessEnv): string | null {
  for (const name of card.program) {
    const place = lookFor(name, environment);
    if (place) return place;
  }
  return null;
}

/** A short question to the program. Code null: it could not be started, or did not come to an end. */
const ask = (program: string, words: readonly string[], environment: NodeJS.ProcessEnv): Promise<{ code: number | null; said: string }> =>
  new Promise((resolve) => {
    const child = execFile(program, [...words], { env: environment, timeout: 15_000, killSignal: 'SIGKILL', maxBuffer: 4 * 1024 * 1024 }, (error, said) =>
      resolve({ code: !error ? 0 : typeof error.code === 'number' ? error.code : null, said }));
    child.stdin?.end();
  });

export async function findByCard(card: Card, given: NodeJS.ProcessEnv, isBrief = false): Promise<Found> {
  const environment = environmentOf(card, given);
  const program = programOf(card, environment);
  const { command, address } = card.install;
  const install = command || address ? { ...(command && { command }), ...(address && { address }) } : undefined;
  if (!program) return { installed: false, version: null, path: null, signedIn: null, toDo: howToGet(install, environment) };
  const version = /\d+\.\d+[\w.+-]*/.exec((await ask(program, card.version, environment)).said)?.[0] ?? null;
  let signedIn: boolean | null = null;
  if (card.signIn?.keys.some((name) => environment[name])) signedIn = true;
  else if (card.signIn?.check && !isBrief) {
    const { code } = await ask(program, card.signIn.check, environment);
    signedIn = code === null ? null : code === 0;
  }
  return { installed: true, version, path: program, signedIn, toDo: signedIn === false ? { command: card.signIn!.command } : null };
}

export async function modelsByCard(card: Card, given: NodeJS.ProcessEnv): Promise<ModelChoice[]> {
  const { list, ask: words } = card.models;
  const known = list.map(({ label, note, ...model }, rank): ModelChoice => ({ ...model, label: label ?? model.id, ...(note && { note }), fast: false, rank }));
  if (!words) return known;
  const environment = environmentOf(card, given);
  const program = programOf(card, environment);
  const { code, said } = program ? await ask(program, words, environment) : { code: null, said: '' };
  if (code !== 0) throw trouble('agent-error', `${card.label} did not tell its models.`);
  const ids = said.split('\n').map((line) => line.trim()).filter((line) => /^[\w./:@-]+$/.test(line) && !/^-|:$/.test(line) && !known.some(({ id }) => id === line));
  return [...known, ...ids.map((id, index): ModelChoice => ({ id, label: id, efforts: [], defaultEffort: null, fast: false, context: null, rank: known.length + index }))];
}
