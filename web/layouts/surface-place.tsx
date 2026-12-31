import { Piece } from '../frame/pieces.tsx';
import { useWidth } from '../frame/width.ts';
import { SurfaceMention } from '../surfaces/mention.tsx';
import { useLayout } from './layout.ts';
import { surfacesOpenInTalk } from './places.ts';

/** Where an agent put up a screen: a card that opens it in its place (`inline`), or leads to it in the panel, on a phone to a page of its own. */
export function SurfaceHere({ surfaceId, isOpen, onOpen }: { surfaceId: string; isOpen: boolean; onOpen: () => void }) {
  const [layout, width] = [useLayout(), useWidth()];
  const opensHere = surfacesOpenInTalk[layout] && width !== 'phone';
  // It comes a moment later. Its room is there at once, so that the talk does not run after what grows.
  if (opensHere && isOpen) return <div className="surface-opened"><Piece is="SurfaceView" surfaceId={surfaceId} in="talk" onFold={onOpen} /></div>;
  return <SurfaceMention surfaceId={surfaceId} {...(opensHere && { onOpen })} />;
}
