import { FolderLock, FolderPlus, Monitor } from 'lucide-react';
import type { ReactNode } from 'react';
import type { Machine } from '../../protocol/machines.ts';
import { ProjectAddedSchema } from '../../protocol/services.ts';
import { go, placeNow } from '../frame/place.ts';
import { ProjectPicker } from '../list/project-picker.tsx';
import { ask } from '../live/ask.ts';
import { isLoose } from '../live/loose.ts';
import { useMachines } from '../live/machines.ts';
import type { MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { beginIn, usePicking } from './begin-in.tsx';

/** Where a new chat works: without a folder, in one that is no project yet, or in a project. `also`: what else is chosen there for the project of now. */
export function BeginIn({ button, value, also = [] }: { button: ReactNode; value?: string | null; also?: MenuItem[] }) {
  const machines = useMachines();
  const [, setPicking] = usePicking();
  const pick = (on: Machine | null) => {
    setPicking(on);
    if (placeNow().view !== 'new') go({ view: 'new' });
  };
  const choose = (id: string) => {
    setPicking(false);
    beginIn(id);
  };
  return (
    <ProjectPicker
      button={button} value={value} onPick={choose}
      first={[
        { label: t('list.noFolder'), icon: FolderLock, ...(value != null && isLoose(value) && { on: true }), onPress: async () => choose((await ask(ProjectAddedSchema, '/api/projects', { method: 'POST', body: { kind: 'loose' } })).project!.id) },
        { label: t('frame.otherFolder'), icon: FolderPlus, onPress: () => pick(null) },
        ...machines.filter(({ state }) => state === 'on').map((one) => ({ label: t('frame.otherFolderOn', { machine: one.name }), icon: Monitor, onPress: () => pick(one) })),
        ...also,
      ]}
    />
  );
}
