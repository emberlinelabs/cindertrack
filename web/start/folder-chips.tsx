import { X } from 'lucide-react';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { short } from './folder-picker.tsx';
import './start.css';

const nameOf = (folder: string) => folder.split(/[\\/]/).filter(Boolean).at(-1) ?? folder;

/** The further folders of a chat, each with what takes it off again. */
export function FolderChips({ folders, home, onRemove }: { folders: string[]; home: string | undefined; onRemove: (folder: string) => void }) {
  if (folders.length === 0) return null;
  return (
    <ul className="further-folders" aria-label={t('further.head')}>
      {folders.map((folder) => <li key={folder}><code dir="ltr">{short(folder, home)}</code><Button kind="bare" icon={X} hint={t('further.remove', { folder: nameOf(folder) })} onPress={() => onRemove(folder)} /></li>)}
    </ul>
  );
}
