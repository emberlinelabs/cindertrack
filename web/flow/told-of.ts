import type { Act } from '../../protocol/events.ts';
import type { FlowAct } from '../../protocol/stats.ts';
import type { Told } from '../chat/act-words.ts';

/** An act as the talk has it, as far as the core tells it here. */
export function toldOf({ kind, text, files, state }: FlowAct): Told {
  const acts: Record<Act['kind'], Act> = {
    run: { kind: 'run', command: text }, read: { kind: 'read', path: text }, change: { kind: 'change', files: (files ?? [text]).map((path) => ({ path, how: 'edit' })) }, search: { kind: 'search', query: text },
    fetch: { kind: 'fetch', address: text }, helper: { kind: 'helper', title: text }, plan: { kind: 'plan', steps: [] }, other: { kind: 'other', name: text, input: null },
  };
  // Most searches that fail have only found nothing, and which did is not told here: none is called out in the line of several.
  return { body: { act: acts[kind as Act['kind']], state, ...(kind === 'search' && { output: { exitCode: 1 } }) } };
}
