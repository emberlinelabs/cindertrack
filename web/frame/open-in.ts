import { AppWindow } from 'lucide-react';
import { ProgramsSchema } from '../../protocol/more-settings.ts';
import { useAnswer } from '../live/answers.ts';
import { useGuest } from '../live/guest.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import type { MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';
import { isOnComputer } from './open-file.ts';

/** The line of a menu that opens a file or a folder in a program one picks there; `''` is the whole folder. None where the window would open far from the person. */
export function useOpenIn(of: FilesOf): (path: string) => MenuItem[] {
  const isBefore = useGuest() === null && isOnComputer(of.projectId);
  const programs = useAnswer(ProgramsSchema, isBefore ? '/api/programs' : null).value?.programs ?? [];
  return (path) => (!isBefore || programs.length === 0 ? [] : [{
    label: t('file.openIn'), icon: AppWindow,
    items: programs.map(({ id, label }) => ({ label, onPress: () => askCore(wayTo(of, 'files/open-in'), { method: 'POST', body: { path, program: id } }) })),
  }]);
}
