import { useSyncExternalStore } from 'react';
import { onWorn, wornNow, type Layout } from '../frame/look.ts';

export { wear, type Layout, type Look, type Palette } from '../frame/look.ts';

export const useLayout = (): Layout => useSyncExternalStore(onWorn, () => wornNow().layout);
