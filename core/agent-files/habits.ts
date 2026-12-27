import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import type { z } from 'zod';

import type { Json, SettingsFile } from '../../adapters/places.ts';
import type { CloudWishSchema, HabitsSchema, HabitWishSchema } from '../../protocol/agent-own.ts';
import { git, line, run, RunError } from '../git/run.ts';
import { Refusal } from '../refusal.ts';
import { openSettings, saveSettings, type Desk } from './desk.ts';
import { partOf } from './places.ts';
import { withoutSecrets } from './secrets.ts';
import { put, valueAt } from './settings-text.ts';

const texts = (value: unknown): string[] => (typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((one) => typeof one === 'string') : []);
const none = () => new Refusal(409, 'cannot', 'This agent has no such setting.');

/** What the first of these files says that says anything. One that cannot be read says nothing. */
function saidIn(desk: Desk, files: SettingsFile[], at: string[]): string | undefined {
  for (const file of files) {
    try {
      const said = valueAt(openSettings(desk, file).value, at);
      if (typeof said === 'string') return said;
    } catch {}
  }
  return undefined;
}

/** What an agent's own file says of a few things its page shows. `withNames`: also which styles there are, for which its program has to be started. */
export async function readHabits(desk: Desk, agent: string, withNames = true): Promise<z.input<typeof HabitsSchema>> {
  const { habits: its, checkup, cloud } = partOf(desk.look, agent, 'person').at;
  if (!its) return { habits: null, checkup: Boolean(checkup), cloud: Boolean(cloud) };
  const { value } = openSettings(desk, its.file);
  const at = (one: { at: string[] } | undefined) => one && valueAt(value, one.at);
  const [style, foldAt, summary] = [at(its.style), at(its.foldAt), at(its.summary)];
  // Without its program what is chosen can still be seen, and taken back.
  const names = (withNames && (await its.style?.names(desk.look.world.environment).catch(() => []))) || [];
  const ofProject = its.style?.over && saidIn(desk, its.style.over, its.style.at);
  return {
    checkup: Boolean(checkup), cloud: Boolean(cloud),
    habits: {
      file: its.file.file,
      style: its.style ? { now: typeof style === 'string' ? style : null, names, ...(ofProject !== undefined && { ofProject }) } : null,
      sandbox: its.sandbox ? at(its.sandbox) === true : null,
      sandboxMore: its.sandboxMore ? { auto: valueAt(value, its.sandboxMore.auto) !== false, excluded: texts(valueAt(value, its.sandboxMore.excluded)) } : null,
      foldAt: its.foldAt ? { now: typeof foldAt === 'number' ? foldAt : null, least: its.foldAt.least } : null,
      reserve: its.reserve ? texts(at(its.reserve)) : null,
      summary: its.summary ? { now: typeof summary === 'string' ? summary : null, names: [...its.summary.names] } : null,
      codeMode: its.codeMode ? at(its.codeMode) === its.codeMode.on : null,
    },
  };
}

export function writeHabits(desk: Desk, { agent, set }: z.infer<typeof HabitWishSchema>): void {
  const its = partOf(desk.look, agent, 'person').at.habits;
  if (!its) throw none();
  if (typeof set.foldAt === 'number' && its.foldAt && set.foldAt < its.foldAt.least) throw new Refusal(400, 'too-small', `This agent compacts its context at ${its.foldAt.least} tokens at the earliest.`);
  if (set.summary && its.summary && !its.summary.names.includes(set.summary)) throw none();
  const listed = (all: string[]): Json | undefined => (all.length > 0 ? all : undefined);
  /** Where each is written; what is undefined there leaves the choice to the agent. */
  const wishes: { [Name in keyof typeof set]-?: [string[] | undefined, () => Json | undefined] } = {
    style: [its.style?.at, () => set.style ?? undefined],
    sandbox: [its.sandbox?.at, () => set.sandbox || undefined],
    foldAt: [its.foldAt?.at, () => set.foldAt ?? undefined],
    reserve: [its.reserve?.at, () => listed(set.reserve!)],
    auto: [its.sandboxMore?.auto, () => (set.auto ? undefined : false)],
    excluded: [its.sandboxMore?.excluded, () => listed(set.excluded!)],
    summary: [its.summary?.at, () => set.summary ?? undefined],
    codeMode: [its.codeMode?.at, () => (set.codeMode ? its.codeMode!.on : undefined)],
  };
  saveSettings(desk, its.file, openSettings(desk, its.file), (text) =>
    (Object.keys(wishes) as (keyof typeof set)[]).filter((name) => set[name] !== undefined).reduce((next, name) => {
      const [way, value] = wishes[name];
      if (!way) throw none();
      return put(its.file.format, next, way, value());
    }, text));
}

const longest = 60_000;
/** What the agent's own command finds when it looks over its installation and settings. It starts no turn. */
export async function checkUp(desk: Desk, agent: string, environment: NodeJS.ProcessEnv): Promise<{ text: string }> {
  const { checkup } = partOf(desk.look, agent, 'person').at;
  if (!checkup) throw none();
  return printed(desk.look.project ?? desk.look.world.home, checkup.program(environment), checkup.words, environment);
}

/** Codex writes an `error.log`, with the id of the account in it, wherever it runs. So it runs in a folder that goes again, and its Git is told where the project is. */
async function beside<T>(project: string | null, work: (folder: string, more: NodeJS.ProcessEnv) => Promise<T>): Promise<T> {
  const said = project === null ? null : await git(project, ['rev-parse', '--path-format=absolute', '--git-dir', '--show-toplevel']).catch(() => null);
  const [own, top] = said ? line(said).split('\n') : [];
  const folder = mkdtempSync(path.join(tmpdir(), 'cindertrack-cloud-'));
  try {
    return await work(folder, own && top ? { GIT_DIR: own, GIT_WORK_TREE: top } : {});
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}

/** Work at the agent's maker. Every one of these asks there, with the sign-in of the agent, so none is run before somebody presses. */
export async function inCloud(desk: Desk, { agent, act }: z.infer<typeof CloudWishSchema>, environment: NodeJS.ProcessEnv): Promise<{ text: string }> {
  const { cloud } = partOf(desk.look, agent, 'person').at;
  if (!cloud) throw none();
  if (act.do === 'apply' && desk.look.project === null) throw new Refusal(409, 'cannot', 'Choose a project first.');
  const words = act.do === 'list' ? cloud.list : act.do === 'begin' ? cloud.begin(act) : cloud[act.do](act.id);
  return beside(desk.look.project, (folder, more) => printed(folder, cloud.program(environment), words, { ...environment, ...more }));
}

async function printed(folder: string, program: string | null | undefined, words: string[], environment: NodeJS.ProcessEnv): Promise<{ text: string }> {
  if (!program) throw new Refusal(409, 'cannot', 'The agent did not answer.');
  const any = Array.from({ length: 256 }, (_, code) => code);
  const { out, said } = await run(program, words, folder, { env: { ...environment, NO_COLOR: '1' }, time: longest, size: 1024 * 1024, ok: any }).catch((error: unknown) => {
    if (error instanceof RunError) throw new Refusal(409, 'failed', 'The agent did not answer.');
    throw error;
  });
  // What it says apart is the same where it says nothing apart.
  const all = [...new Set([String(out).trim(), said.trim()])].join('\n');
  return { text: withoutSecrets(stripVTControlCharacters(all).trim(), environment as Record<string, string>) };
}
