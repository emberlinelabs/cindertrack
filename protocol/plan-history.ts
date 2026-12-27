import { z } from 'zod';

import { StatsSchema } from './stats.ts';

/** What one model used of a plan on one day of a period; `price` in US dollars at list prices, null: not known. What a key paid for is not in it. */
const SpentSchema = z.object({ day: z.number().int(), model: z.string(), tokens: z.number(), price: z.number().nullable() });
export type Spent = z.infer<typeof SpentSchema>;

/** One week or month of a meter, from one reset to the next. Its days are 24 hours each, counted from `from`; the last one may be shorter. */
const PeriodSchema = z.object({
  from: z.number(),
  to: z.number(),
  /** What the provider said last, from 0 to 1. */
  share: z.number(),
  /** All the meter rose. More than `share` where the provider set it back meanwhile. */
  rose: z.number(),
  setBack: z.array(z.object({ at: z.number(), from: z.number(), to: z.number() })),
  /** Each holds until the next. */
  points: z.array(z.object({ at: z.number(), share: z.number() })),
  /** How far it moved on each day that has begun; null: nothing was heard on it. */
  days: z.array(z.number().nullable()),
  /** The hours in which it rose, counted from `from`. */
  hours: z.array(z.object({ hour: z.number().int(), share: z.number() })),
  /** Empty for the meter of one model beside one for all: it is in that one's. */
  spent: z.array(SpentSchema),
});
export type Period = z.infer<typeof PeriodSchema>;

/**
 * `GET /api/stats/plan?adapter=`: how the meters of one provider went, and what was spent meanwhile.
 * A meter with `only` counts one kind of models: beside one for all it is a part of that; without one it is a pool of its own.
 */
export const PlanHistorySchema = z.object({
  meters: z.array(z.object({
    id: z.string(),
    span: z.enum(['week', 'month']),
    only: z.string().nullable(),
    /** Where the period that runs now leads, by the reckoning all pages share; null: nobody can say, and `why` as in `StatsSchema.pace`. */
    ahead: z.object({ at: z.number(), share: z.number() }).nullable(),
    why: StatsSchema.shape.pace.element.shape.why,
    /** The newest first. */
    periods: z.array(PeriodSchema),
  })),
  /** The windows of a few hours, the oldest first, and how full each became. */
  windows: z.array(z.object({ only: z.string().nullable(), last: z.array(z.object({ to: z.number(), share: z.number() })) })),
});
export type PlanHistory = z.infer<typeof PlanHistorySchema>;
