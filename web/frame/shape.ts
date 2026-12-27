import type { SettingValues } from '../../protocol/services.ts';

/** One of `shapes/`; `cinder` is ours and is how the parts are written. */
export type Shape = SettingValues['shape'];

/**
 * The sheet of a shape, and the colours of a palette that is not ours. They come when somebody wears one, or looks at it in the settings. Without
 * them the page has ours, and nothing is lost. For whoever wears neither there is nothing to wait for.
 */
export const fetchShape = (...worn: (string | null | undefined)[]): Promise<unknown> | undefined =>
  worn.some((name) => name && name !== 'cinder') ? import('./shape-sheets.ts').then(({ fetchSheets }) => fetchSheets(worn)).catch(() => {}) : undefined;
