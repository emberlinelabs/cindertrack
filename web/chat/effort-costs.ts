import { useEffect, useState } from 'react';

import { machineOf } from '../../protocol/machines.ts';
import type { Agent } from '../../protocol/services.ts';
import { EffortsSchema, type Efforts } from '../../protocol/stats.ts';
import { ask } from '../live/ask.ts';
import { moneyOf, partOf } from '../stats/numbers.ts';
import { short, t } from '../words/words.ts';
import type { Model } from './models.ts';

/** What the person's own turns with this model usually took at an effort, in a sentence; empty until that is known. Null: here nobody knows. */
export function useEffortCosts(agent: Agent | undefined, model: Model | undefined, beside: string): ((effort: string | null) => string) | null {
  const names = model ? [...new Set([model.id, model.runsAs ?? model.id])] : [];
  const about = String(new URLSearchParams([['adapter', agent?.id ?? ''], ...names.map((name) => ['model', name])]));
  /** `all` null: it could not be told. */
  const [known, setKnown] = useState<{ about: string; all: Efforts['efforts'] | null }>({ about: '', all: [] });
  // What is added up over all turns stays on its own computer.
  const isHere = agent !== undefined && machineOf(beside) === null;
  useEffect(() => {
    if (isHere) void ask(EffortsSchema, `/api/stats/efforts?${about}`).then(({ efforts }) => setKnown({ about, all: efforts }), () => setKnown({ about, all: null }));
  }, [isHere, about]);
  const { all } = known;
  if (!isHere || !all) return null;
  return (effort) => {
    if (known.about !== about) return '';
    const its = all.find((one) => one.effort === effort) ?? (effort === model?.defaultEffort ? all.find((one) => one.effort === null) : undefined);
    if (!its) return t('box.turnTakes.unknown');
    if (its.share !== null) return t('box.turnTakes.share', { share: partOf(its.share) });
    return its.price !== null ? t('box.turnTakes.price', { price: moneyOf(its.price) }) : t('box.turnTakes.tokens', { tokens: short(its.tokens) });
  };
}
