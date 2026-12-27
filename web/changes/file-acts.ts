import { AppWindow, Copy, ExternalLink, FolderOpen, MessageSquarePlus } from 'lucide-react';
import type { SettingsAnswer } from '../../protocol/services.ts';
import { copy } from '../chat/copy.tsx';
import { putBehind } from '../chat/draft.ts';
import { isOnComputer, openFile } from '../frame/open-file.ts';
import { useOpenIn } from '../frame/open-in.ts';
import { go } from '../frame/place.ts';
import { tellFailed } from '../list/way-back.ts';
import { answerNow } from '../live/answers.ts';
import { useGuest } from '../live/guest.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import type { MenuItem } from '../parts/menu.tsx';
import { t } from '../words/words.ts';

/** What one does with a file whose differences are read. `top`: where the repository lies, `within`: the part of it that is the project. */
export function useFileActs(of: Required<FilesOf>, { top, within }: { top: string; within: string }): (file: { path: string; how: string }) => MenuItem[] {
  // Elsewhere, or for the files of another computer, the window would open where nobody sits.
  const isBefore = useGuest() === null && isOnComputer(of.projectId);
  const openIn = useOpenIn(of);
  return ({ path, how }) => {
    const place = { view: 'files', chatId: of.chatId, path: path.startsWith(within) ? path.slice(within.length) : path } as const;
    const isThere = how !== 'delete';
    const isChosen = Boolean((answerNow('/api/settings') as SettingsAnswer | null)?.values.openIn);
    return [
      ...(isThere ? [{ label: t('change.openFile'), icon: ExternalLink, onPress: () => go(place) }] : []),
      ...(isThere && isBefore && isChosen ? [{ label: t('change.openOutside'), icon: AppWindow, onPress: () => openFile(place) }] : []),
      ...(isThere ? openIn(place.path) : []),
      ...(isThere && isBefore ? [{ label: t('file.showThere'), icon: FolderOpen, onPress: () => askCore(wayTo(of, 'files/open-in'), { method: 'POST', body: { path: place.path, show: true } }).catch(tellFailed) }] : []),
      { label: t('file.mention'), icon: MessageSquarePlus, onPress: () => putBehind(of.chatId, `\`${path}\``) },
      { label: t('file.copyPath'), icon: Copy, onPress: () => void copy(path) },
      ...(top ? [{ label: t('file.copyWholePath'), icon: Copy, onPress: () => void copy(`${top}/${path}`) }] : []),
    ];
  };
}
