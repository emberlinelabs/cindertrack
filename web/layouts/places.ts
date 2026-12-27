import type { Tab } from '../frame/areas.ts';
import type { Layout } from '../frame/look.ts';

/** The pages of the panel, in their order. */
export const tabsOf: Record<Layout, readonly Tab[]> = {
  inline: ['changes', 'files', 'terminal', 'flow'],
  beside: ['goals', 'changes', 'terminal', 'files', 'flow'],
  track: ['changes', 'files', 'terminal', 'flow'],
};
/** Where a screen an agent made opens in the talk, under what was said of it. */
export const surfacesOpenInTalk: Record<Layout, boolean> = { inline: true, beside: false, track: true };
/** Where there is room for both, a goal opens in the talk and not in the panel. */
export const goalsStandInTalk: Record<Layout, boolean> = { inline: true, beside: false, track: true };
/** One line leads from the logo over the goals and down along the talk; the head of the talk stands over it. */
export const hasTrack: Record<Layout, boolean> = { inline: false, beside: false, track: true };
