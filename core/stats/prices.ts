import type { Used } from '../goals/budget.ts';

/** US dollars for a million tokens. */
type Price = Used;

/**
 * Anthropic's public list prices as they stood on 2026-12-10, writing to the cache for 5 minutes. A model that is not here has no price rather than
 * a guessed one. shortcut: a prompt of Haiku 5.5 over 100,000 tokens, fast mode and the cache of an hour cost more and are not told apart.
 */
const prices: [names: string[], input: number, output: number, cacheRead: number, cacheWritten: number][] = [
  [['fable-5-2', 'mythos-5-2'], 8, 40, 0.2, 10],
  [['fable-5-1', 'mythos-5-1'], 10, 50, 0.25, 12.5],
  [['fable-5', 'mythos-5'], 10, 50, 1, 12.5],
  [['opus-5-6', 'opus-5-5'], 4, 20, 0.2, 5],
  [['opus-5', 'opus-4-8', 'opus-4-7', 'opus-4-6'], 5, 25, 0.5, 6.25],
  [['sonnet-5-6', 'sonnet-5-5'], 2, 10, 0.1, 2.5],
  [['sonnet-5'], 2, 10, 0.2, 2.5],
  [['sonnet-4-6'], 3, 15, 0.3, 3.75],
  [['haiku-5-5'], 0.1, 0.5, 0.01, 0.125],
  [['haiku-4-5'], 1, 5, 0.1, 1.25],
];

/** `opus-5` is not `opus-5-7`; a date behind the name is no other model. */
const isNamed = (model: string, name: string) => new RegExp(`(?:^|[^a-z0-9])${name}(?![\\d]|-\\d{1,2}(?!\\d))`).test(model);

// By the model, because every part of every sum asks.
const known = new Map<string, Price | null>();
function priceOf(model: string): Price | null {
  if (!known.has(model)) known.set(model, lookUp(model));
  return known.get(model)!;
}
function lookUp(model: string): Price | null {
  const found = prices.find(([names]) => names.some((name) => isNamed(model, name)));
  if (!found) return null;
  const [, input, output, cacheRead, cacheWritten] = found;
  return { input, output, cacheRead, cacheWritten };
}

const sumOf = (used: Used, price: Price) => (used.input * price.input + used.output * price.output + used.cacheRead * price.cacheRead + used.cacheWritten * price.cacheWritten) / 1e6;

/** What these tokens cost at the most: a model we have no price for counts as the dearest of its family, or of all. */
export function costAtMost(used: Used, model: string | null): number {
  const known = model === null ? null : priceOf(model);
  if (known) return sumOf(used, known);
  const family = prices.filter(([names]) => names.some((name) => model?.includes(name.split('-')[0]!)));
  return Math.max(...(family.length > 0 ? family : prices).map(([, input, output, cacheRead, cacheWritten]) => sumOf(used, { input, output, cacheRead, cacheWritten })));
}

/** What these tokens cost by the word of their provider, or else would have cost by key; null for a model whose price we do not know. */
export function costOf(used: Used, model: string): number | null {
  if (used.price != null) return used.price;
  const price = priceOf(model);
  return price && sumOf(used, price);
}
