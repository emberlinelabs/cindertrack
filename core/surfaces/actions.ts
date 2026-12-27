import type { Binding } from '../../protocol/surfaces.ts';
import { minutesFor, runCheck } from '../goals/check-run.ts';
import { endOf as howItEnded } from '../goals/proofs.ts';
import type { Store } from '../store/open.ts';
import type { BindingRow } from '../store/surfaces.ts';
import { endOf, inside } from './inside.ts';
import { saidFor, wordsIn } from '../words/words.ts';

/** So much of an answer or a file is read. */
const mostAnswer = 2 * 1024 * 1024;
/** So much of it is shown when it is only text: the end, where a log grows. */
const mostText = 200_000;
const mostSaid = 600;

export interface Place {
  surfaceId: string;
  projectId: string;
  /** Where commands run and files are looked for. */
  folder: string;
}

export type Actions = ReturnType<typeof actionsOf>;

/** Carries out what a surface has the core do: each binding once at a time, whoever presses. */
export function actionsOf(ports: {
  store: Store;
  environment(of: { project: string; folder: string }): NodeJS.ProcessEnv;
  language(): string;
  now(): number;
  beginGoal(surfaceId: string, wish: string): Promise<void>;
  /** Puts what a source found into the data. */
  fill(surfaceId: string, path: string, value: unknown): void;
  /** The lines of what a source may tell about: goals, chats, Git, plan. */
  stateOf(place: Place, of: Extract<Binding['does'], { type: 'state' }>['of']): unknown;
  /** A binding looks different now. */
  changed(surfaceId: string): void;
}) {
  const { store, now, language, fill, changed } = ports;
  const running = new Map<string, { row: BindingRow; surfaceId: string; stop: AbortController; over: Promise<void> }>();
  const keyOf = (surfaceId: string, id: string) => `${surfaceId} ${id}`;

  /** What came of it: `value` is for the data; `said`, where it failed, for the person. */
  async function carryOut(place: Place, { does }: BindingRow, signal: AbortSignal): Promise<{ ok: boolean; said?: string; value?: unknown }> {
    const say = wordsIn(language());
    switch (does.type) {
      case 'command': {
        const minutes = minutesFor(store.settings, place.projectId);
        const ran = await runCheck(does.command, { folder: place.folder, environment: ports.environment({ project: place.projectId, folder: place.folder }), limit: minutes * 60_000, signal, answer: mostAnswer });
        const how = howItEnded(say, ran, minutes) + (ran.stopped !== 'limit' && ran.exitCode === null ? `: ${ran.tail}` : '');
        if (ran.exitCode !== 0) return { ok: false, said: `${ran.exitCode === null ? '' : ran.tail.trim().slice(-mostSaid)}\n${how}`.trim() };
        return { ok: true, value: asValue(ran.answer) };
      }
      case 'file': {
        const read = endOf(inside(place.folder, does.path), mostAnswer);
        return read ? { ok: true, value: asValue(read.text) } : { ok: false, said: say('surface.noFile', { path: does.path }) };
      }
      case 'state':
        return { ok: true, value: await ports.stateOf(place, does.of) };
      case 'open-file':
        // The screen opens it; here it is only made sure that it may.
        return endOf(inside(place.folder, does.path), 0) ? { ok: true } : { ok: false, said: say('surface.noFile', { path: does.path }) };
      case 'begin-goal':
        await ports.beginGoal(place.surfaceId, does.wish);
        return { ok: true };
    }
  }

  async function run(place: Place, row: BindingRow, stop: AbortController): Promise<void> {
    const { surfaceId, id } = row;
    let result;
    try {
      result = await carryOut(place, row, stop.signal);
      if (result.ok && row.path !== null && !stop.signal.aborted) fill(surfaceId, row.path, result.value);
    } catch (error) {
      result = { ok: false, said: wordsIn(language())('surface.notDone', { why: saidFor(language())((error as Error).message) }) };
    }
    // Of one that was stopped the next may run already, under the same name.
    if (stop.signal.aborted) return;
    running.delete(keyOf(surfaceId, id));
    // The row may have been written anew meanwhile, by whoever changed the surface.
    const current = store.surfaces.bindings(surfaceId).find((one) => one.id === id);
    if (!current) return;
    if (isQuiet(row) && current.ran !== null && result.ok === (current.state !== 'failed') && result.said === current.ran.said) return;
    // Asked about anew while it ran, it stays so.
    const state = current.state === 'asked' ? 'asked' : result.ok ? 'resting' : 'failed';
    store.surfaces.changeBinding(surfaceId, id, { state, agreedAt: current.agreedAt, ran: { at: now(), ...(result.said !== undefined && { said: result.said }) } });
    changed(surfaceId);
  }

  return {
    /** Begins it, if it does not run already. What it resolves with is its end. */
    begin(place: Place, row: BindingRow): Promise<void> {
      const key = keyOf(place.surfaceId, row.id);
      const already = running.get(key);
      if (already) return already.over;
      const stop = new AbortController();
      const its = { row, surfaceId: place.surfaceId, stop, over: Promise.resolve() };
      running.set(key, its);
      its.over = run(place, row, stop);
      if (!isQuiet(row)) changed(place.surfaceId);
      return its.over;
    },
    isRunning: (surfaceId: string, id: string) => running.has(keyOf(surfaceId, id)),
    /** Ends what runs of this surface, all of it or what is no longer among these. */
    stop(surfaceId: string, stays: (row: BindingRow) => boolean = () => false): void {
      for (const [key, one] of running) {
        if (one.surfaceId !== surfaceId || stays(one.row)) continue;
        one.stop.abort();
        running.delete(key);
      }
    },
    async close(): Promise<void> {
      const all = [...running.values()];
      for (const { stop } of all) stop.abort();
      await Promise.allSettled(all.map(({ over }) => over));
    },
  };
}

/** A file or a state is read in a moment, again and again: that it runs is no news, only that it cannot. */
const isQuiet = ({ does }: BindingRow) => does.type === 'file' || does.type === 'state';

/** JSON where it is JSON, else the end of the text. */
function asValue(text: string): unknown {
  const whole = text.trim();
  try {
    // Null would take the place away.
    return JSON.parse(whole) ?? '';
  } catch {
    return whole.slice(-mostText);
  }
}
