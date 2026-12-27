import type { Sum } from '../../protocol/stats.ts';
import { share, t } from '../words/words.ts';

export const least = 0.001;
/** What is less than can be written is said to be less, not nothing. */
export const partOf = (value: number): string => (value > 0 && value < least ? t('stats.less', { share: share(least) }) : share(value));

export const tokensOf = ({ input, cacheRead, cacheWritten, output }: Pick<Sum, 'input' | 'cacheRead' | 'cacheWritten' | 'output'>): number => input + cacheRead + cacheWritten + output;
const usd = (value: number, options: Intl.NumberFormatOptions = {}): string => new Intl.NumberFormat(document.documentElement.lang || 'en', { style: 'currency', currency: 'USD', currencyDisplay: 'narrowSymbol', trailingZeroDisplay: 'stripIfInteger', ...options }).format(value);
const cent = 0.01;
/** What a key paid, by the list prices of the provider; null where a price is not known. */
export const moneyOf = (value: number): string => (value > 0 && value < cent ? t('stats.less', { share: usd(cent) }) : usd(value));
/** What chats of this agent have spent by a key of the person's. */
export const creditsAt = (agent: string): `/api/${string}` => `/api/credits?${new URLSearchParams({ agent })}`;
