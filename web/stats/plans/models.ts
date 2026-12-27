import type { PlanHistory, Period, Spent } from '../../../protocol/plan-history.ts';
import { short, t } from '../../words/words.ts';
import { moneyOf } from '../numbers.ts';

/** How many models have a colour of their own; the rest stand together. */
const mostHues = 4;

/** "Opus 5.6" and "Opus 5.5" are one to whoever looks at a month; "GPT-6.2-Sol" is a name of its own. */
export const familyOf = (name: string): string => {
  const plain = /^claude-([a-z]+)-\d/.exec(name)?.[1];
  return plain ? plain.charAt(0).toUpperCase() + plain.slice(1) : name.replace(/\s\d+(?:\.\d+)*$/, '');
};

export interface Part { name: string; hue: number | null; value: number }

/** What is counted for one meter, and under which names and colours: the same in every chart and table of it. */
export function measureOf(meter: PlanHistory['meters'][number], nameOf: (model: string) => string) {
  const all = meter.periods.flatMap(({ spent }) => spent);
  const tokensOf = (some: Spent[]) => some.reduce((sum, { tokens }) => sum + tokens, 0);
  const unpriced = all.filter(({ price }) => price === null);
  // Dollars where most of it has a price, for some providers nobody lists any.
  const isPriced = all.length > 0 && tokensOf(unpriced) * 2 <= tokensOf(all);

  // By the first day each was used, so that a colour stays with its model whoever uses most today.
  const names: string[] = [];
  for (const { spent } of meter.periods.toReversed()) {
    for (const one of spent.toSorted((a, b) => a.day - b.day || b.tokens - a.tokens)) {
      const name = familyOf(nameOf(one.model));
      if (!names.includes(name)) names.push(name);
    }
  }
  /** In the order of their colours; null: all that have none. */
  function partsOf(spent: Spent[]): Part[] {
    const sums = new Map<number | null, number>();
    for (const one of spent) {
      const at = names.indexOf(familyOf(nameOf(one.model)));
      const hue = at < mostHues ? at : null;
      sums.set(hue, (sums.get(hue) ?? 0) + (isPriced ? (one.price ?? 0) : one.tokens));
    }
    return [...sums].filter(([, value]) => value > 0).map(([hue, value]) => ({ name: hue === null ? '' : names[hue]!, hue, value })).sort((a, b) => (a.hue ?? mostHues) - (b.hue ?? mostHues));
  }
  return {
    isPriced,
    partsOf,
    /** The colour of the model that a meter of its own counts; null: it was not used here. */
    hueOf: (only: string): number | null => { const at = names.findIndex((name) => name.toLowerCase().includes(only.toLowerCase())); return at >= 0 && at < mostHues ? at : null; },
    sumOf: (spent: Spent[]) => partsOf(spent).reduce((sum, { value }) => sum + value, 0),
    /** Tokens that are in no sum of dollars. */
    missing: isPriced ? tokensOf(unpriced) : 0,
    write: isPriced ? moneyOf : short,
    /** Where nothing beside it says what is counted. */
    say: isPriced ? moneyOf : (value: number) => `${short(value)} ${t('stats.token')}`,
  };
}
export type Measure = ReturnType<typeof measureOf>;

const day = 86_400_000;
/** How many days of 24 hours it has, as the core counts them. */
export const columnsOf = ({ from, to }: Period): number => Math.max(1, Math.round((to - from) / day));
