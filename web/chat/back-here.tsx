import { FileClock, FolderGit2, GitFork, Undo2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { newId } from '../../protocol/ids.ts';
import { idBeside } from '../../protocol/machines.ts';
import { go } from '../frame/place.ts';
import { act } from '../live/act.ts';
import { isLoose } from '../live/loose.ts';
import { useOverSsh } from '../live/machines.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import type { MenuItem } from '../parts/menu.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { FilesBack, keepFiles, type Way } from './files-back.tsx';

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The ways back to right before the row `itemId`, null: the end of the chat. `later`: so many turns go with it. `asks` belongs into the page beside the button. */
export function useBackHere(chatId: string, itemId: string | null, later: number): { branch(): Promise<void>; branchItem: MenuItem; folderItems: MenuItem[]; backItems: MenuItem[]; asks: ReactNode } {
  const chat = useChat(chatId);
  const overSsh = useOverSsh(chatId) !== null;
  const [back, setBack] = useState<{ files: boolean; talk: boolean } | null>(null);
  const [way, setWay] = useState<Way | null>(keepFiles);
  const [trouble, setTrouble] = useState<string | null>(null);
  const attempt = async (work: () => Promise<void>) => {
    setTrouble(null);
    try {
      await work();
    } catch (error) {
      setTrouble(reasonOf(error));
    }
  };
  const branch = (ownFolder?: true) =>
    attempt(async () => {
      const newChatId = idBeside(chatId, newId());
      await act({ type: 'branch', chatId, itemId, newChatId, ...(ownFolder && { ownFolder }) });
      go({ view: 'chat', chatId: newChatId });
    });
  const ask = (files: boolean, talk = true) => {
    // With the files it waits until they were looked at.
    setWay(files ? null : keepFiles);
    setBack({ files, talk });
  };
  const goBack = () =>
    attempt(async () => {
      setBack(null);
      if (back!.talk) await act({ type: 'go-back', chatId, itemId: itemId!, ...way! });
      else await act({ type: 'files-back', chatId, itemId: itemId!, agreed: way!.agreed! });
    });
  return {
    branch: () => branch(),
    branchItem: { label: t('chat.branch'), icon: GitFork, onPress: () => branch() },
    // Without a project there is no repository to cut a folder from.
    folderItems: chat && !isLoose(chat.projectId) && !overSsh ? [{ label: t('chat.branchThen'), icon: FolderGit2, onPress: () => branch(true) }] : [],
    backItems: [
      { label: t('chat.backToHere'), icon: Undo2, onPress: () => ask(false) },
      // How the files were is kept of this computer only.
      ...(overSsh ? [] : [
        { label: t('chat.backWithFiles'), icon: Undo2, onPress: () => ask(true) },
        { label: t('chat.backOnlyFiles'), icon: FileClock, onPress: () => ask(true, false) },
      ]),
    ],
    asks: (
      <>
        {trouble && <Notice level="trouble" onClose={() => setTrouble(null)}>{t('chat.couldNot', { why: trouble })}</Notice>}
        <Dialog
          name={t(back?.talk === false ? 'chat.backFilesAsk' : 'chat.backAsk')}
          open={back !== null}
          onClose={() => setBack(null)}
          answers={
            <>
              <Button label={t('chat.backNot')} onPress={() => setBack(null)} />
              <Button kind="main" label={t('chat.backGo')} off={way === null || (back?.talk === false && !way.agreed)} onPress={goBack} />
            </>
          }
        >
          <p>{back?.talk !== false && `${t('chat.backLoses', { count: later })} `}{t('chat.backUndoable')}</p>
          {back?.files && <><p>{t('chat.backLosesFiles')}</p><FilesBack chatId={chatId} itemId={itemId!} onWay={(found) => setWay(found ?? null)} /></>}
        </Dialog>
      </>
    ),
  };
}
