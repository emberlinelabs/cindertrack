import { Component as Guard, memo, useMemo, type ReactNode } from 'react';
import { t } from '../words/words.ts';
import { GroundContext, useGround, type Component, type Ground } from './ground.ts';
import { drawn } from './parts.tsx';
import type { Spot } from './values.ts';

const top: Spot = { at: '', index: 0 };

/** A drawing of an agent's, in parts of our own. */
export function Drawing({ ground }: { ground: Ground }) {
  return (
    <GroundContext value={ground}>
      <Part id="root" spot={top} />
    </GroundContext>
  );
}

/** One piece by its id. One that is named and not there yet is left out: it may still be on its way. */
export const Part = memo(function Part({ id, spot }: { id: string; spot: Spot }) {
  const its = useGround().parts.get(id);
  if (!its) return null;
  const Its = drawn[its.component];
  if (!Its) return <Missing what={its.component === 'Missing' ? String(its.text) : t('surface.unknownPart', { name: its.component })} />;
  return <Guarded its={its}><Its its={its} spot={spot} /></Guarded>;
}, (before, after) => before.id === after.id && before.spot.at === after.spot.at && before.spot.index === after.spot.index);

/** What was left out says so where it would stand, in one quiet line. */
export const Missing = ({ what }: { what: string }) => (
  // Of a picture the core tells only its name; of a fault what it is, and then for the agent what there would be.
  <p className="surface-missing">{/^[^\s"]+\.\w{2,5}$/.test(what) ? t('surface.missingPicture', { path: what }) : t('surface.missing', { what: what.split('; there ')[0]! })}</p>
);

/** The data is an agent's: a piece that cannot be drawn with it must not take the others along. */
class Guarded extends Guard<{ its: Component; children: ReactNode }, { failed: Component | null; why: string }> {
  override state = { failed: null, why: '' };
  static getDerivedStateFromError = (error: Error) => ({ why: error.message || 'error' });
  override componentDidCatch() {
    this.setState({ failed: this.props.its });
  }
  override render() {
    return this.state.why && (this.state.failed ?? this.props.its) === this.props.its ? <Missing what={`${this.props.its.component}, ${this.state.why}`} /> : this.props.children;
  }
}

/** The parts by their names, for a new version only: those it did not change are other objects, but stand at the same places. */
export const usePartsOf = (parts: unknown): ReadonlyMap<string, Component> =>
  useMemo(() => new Map(((parts as { components?: Component[] })?.components ?? []).map((one) => [one.id, one])), [parts]);
