import { duration, said, t, took, type WordKey } from '../words/words.ts';

/** What the agents and our adapters call the parts of a request, as far as they come often. Any other stands there by its own name. */
const known: Readonly<Record<string, WordKey>> = {
  decisionReason: 'ask.why', blockedPath: 'ask.blocked', description: 'ask.part.what', timeout: 'ask.part.most', run_in_background: 'ask.part.background',
  dangerouslyDisableSandbox: 'ask.part.free', 'outside the project': 'ask.part.outside', files: 'ask.part.files', unknown: 'ask.part.unknown',
};
const ours = new Set(['sandbox', 'files', 'unknown']);

/** A part of a request as a person reads it. The value is only told in other words where nothing of it can be lost. */
export function partOf({ name, value }: { name: string; value: string }): { name: string; value: string } {
  const key = Object.hasOwn(known, name) ? known[name] : undefined;
  if (name === 'timeout' && /^\d{4,}$/.test(value)) return { name: t(key!), value: Number(value) % 60_000 === 0 ? duration(Number(value)) : took(Number(value)) };
  if (value === 'true' || value === 'false') return { name: key ? t(key) : name, value: key ? t(value === 'true' ? 'ask.part.yes' : 'ask.part.no') : value };
  return { name: key ? t(key) : name, value: ours.has(name) ? said(value) : value };
}
