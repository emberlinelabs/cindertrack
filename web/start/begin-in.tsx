import { Plus } from 'lucide-react';
import type { Machine } from '../../protocol/machines.ts';
import { useKept } from '../frame/kept.ts';
import { Piece } from '../frame/pieces.tsx';
import { go, placeNow } from '../frame/place.ts';
import { useLists } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';

/** On which computer the page of a new chat lets a folder be chosen: null for this one, false when none is. */
export const usePicking = () => useKept<Machine | null | false>('new folder', false);

/** Another project on that page is no step to come back from. */
export const beginIn = (projectId: string): void => go({ view: 'new', projectId }, { replace: placeNow().view === 'new' });

/** Begins a chat. With several projects it asks first in which; its key does not, and goes to the one used last. */
export function NewButton({ label, hint }: { label: string; hint?: string }) {
  const several = useLists().projects.filter(({ missing }) => !missing).length > 1;
  const button = (onPress?: () => void) => <Button icon={Plus} label={label} name={t('chat.new')} hint={hint} onPress={onPress} />;
  return several ? <Piece is="BeginIn" button={button()} /> : button(() => go({ view: 'new' }));
}
