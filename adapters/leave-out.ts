import type { AdapterId } from './contract.ts';

/**
 * Agents that can do without one of the person's tool servers in a single chat (`StartInput.serversOff`). Pi knows only all or none; the others
 * have no word for it, or none that was seen to work.
 */
const able = new Set<AdapterId>(['claude', 'codex', 'dsh']);
export const canLeaveOut = (id: AdapterId): boolean => able.has(id);
