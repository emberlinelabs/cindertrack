import { createContext, use, useCallback, useRef, useSyncExternalStore } from 'react';
import type { Binding } from '../../protocol/surfaces.ts';
import { here } from '../live/here.ts';
import { asText, faultOf, isFields, placeOf, valueOf, type Spot } from './values.ts';

/** A piece of a drawing, as the core hands it on: the properties of its part, checked by name but not by what the data holds. */
export interface Component {
  id: string;
  component: string;
  [property: string]: unknown;
}

/** What every part of one drawing stands on. */
export interface Ground {
  surfaceId: string;
  /** The chat it was made in; null: none, as for one that was opened from those of the project. */
  chatId: string | null;
  parts: ReadonlyMap<string, Component>;
  /** The one button that may be the loud one; none while the app itself asks for something. */
  mainId: string | null;
  tell(name: string, values: Record<string, unknown>): Promise<void>;
  run(bindingId: string): Promise<void>;
  openPicture(src: string, name: string): void;
}
export const GroundContext = createContext<Ground | null>(null);
export const useGround = (): Ground => use(GroundContext)!;

/** Reads the data of the surface and draws again only when what was read is another value. */
function useData<T>(read: (data: unknown) => T, isSame: (one: T, other: T) => boolean = Object.is): T {
  const { surfaceId } = useGround();
  const { surfaces } = here().store;
  const last = useRef<{ value: T }>(null);
  return useSyncExternalStore(surfaces.subscribe, () => {
    const value = read(surfaces.now(surfaceId)?.data);
    if (!last.current || !isSame(last.current.value, value)) last.current = { value };
    return last.current.value;
  });
}

/** What a place holds is the same object until it changes, however large. What is put together out of several is made anew at each look. */
const isAlike = (one: unknown, other: unknown) => Object.is(one, other) || JSON.stringify(one) === JSON.stringify(other);
export const useValue = (value: unknown, spot: Spot): unknown =>
  useData((data) => valueOf(value, data, spot), isFields(value) && '@path' in value ? Object.is : isAlike);

export const useText = (value: unknown, spot: Spot): string => asText(useValue(value, spot));
export const useFault = (checks: unknown, spot: Spot): string | null => useData((data) => faultOf(checks, data, spot));

/** A value one can change: what stands in the data now, and how to put something else there. Without a place it cannot be kept. */
export function useField(value: unknown, spot: Spot): [unknown, (next: unknown) => void] {
  const { surfaceId } = useGround();
  const place = isFields(value) && typeof value['@path'] === 'string' ? placeOf(value['@path'], spot) : null;
  const fill = useCallback((next: unknown) => { if (place) here().store.surfaces.fill(surfaceId, place, next); }, [surfaceId, place]);
  return [useValue(value, spot), fill];
}

export function useBinding(id: string | null): Binding | undefined {
  const { surfaceId } = useGround();
  const { surfaces } = here().store;
  return useSyncExternalStore(surfaces.subscribe, () => (id === null ? undefined : surfaces.now(surfaceId)?.bindings.find((one) => one.id === id)));
}

/** What a press carries to the agent, as it is at that moment. */
export function useReader(spot: Spot): (value: unknown) => unknown {
  const { surfaceId } = useGround();
  return (value) => valueOf(value, here().store.surfaces.now(surfaceId)?.data, spot);
}
