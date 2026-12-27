import { useEffect, useRef, useState } from 'react';
import { HouseSchema } from '../../protocol/services.ts';
import type { ChatLine } from '../../protocol/wire.ts';
import { setFolders } from '../list/own.ts';
import { useAnswer } from '../live/answers.ts';
import { useMachineOf } from '../live/machines.ts';
import { t } from '../words/words.ts';
import { FolderChips } from './folder-chips.tsx';
import { FolderPicker } from './folder-picker.tsx';

/** Folders beside its own in which the agent of a chat may work too; each change holds at once. */
export default function FurtherFolders({ chat }: { chat: ChatLine }) {
  const machine = useMachineOf(chat.id);
  const { value: house } = useAnswer(HouseSchema, '/api/house');
  const [isAdding, setAdding] = useState(false);
  const add = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (!isAdding) add.current!.focus(); }, [isAdding]);
  const folders = chat.folders ?? [];
  if (isAdding) return <FolderPicker machine={machine ?? null} beside={chat.folder} onFolder={(folder) => { setAdding(false); void setFolders(chat.id, [...folders, folder]); }} onClose={() => setAdding(false)} />;
  return (
    <>
      <h3>{t('further.head')}</h3>
      <p className="none">{t('further.tells')}</p>
      <FolderChips folders={folders} home={machine ? undefined : house?.computer.home} onRemove={(folder) => void setFolders(chat.id, folders.filter((one) => one !== folder))} />
      <button ref={add} type="button" role="menuitem" onClick={() => setAdding(true)}><bdi>{t('further.add')}</bdi></button>
    </>
  );
}
