import { CornerLeftUp, Folder, FolderGit2, FolderSearch } from 'lucide-react';
import { lazy, Suspense, useState } from 'react';
import { FoldersSchema, ProjectAddedSchema, type Project } from '../../protocol/services.ts';
import type { Machine } from '../../protocol/machines.ts';
import { desktop } from '../frame/desktop.ts';
import { late } from '../frame/late.ts';
import { ask } from '../live/ask.ts';
import { wayOn } from '../live/machines.ts';
import { useAsked } from '../live/use-asked.ts';
import { Breadcrumb, crumbsOf } from '../parts/breadcrumb.tsx';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { Row } from '../parts/row.tsx';
import { t } from '../words/words.ts';
import './start.css';

const FetchRepository = lazy(async () => ({ default: (await late(() => import('./fetch-repository.tsx'))).FetchRepository }));

/** `/Users/me/work` as one says it at this computer: `~/work`. */
export const short = (path: string, home: string | undefined): string => (home && (path === home || path.startsWith(`${home}/`)) ? `~${path.slice(home.length)}` : path);

/** Walks through the folders of a computer until one is chosen; that one becomes a project. */
/** `beside`: the folder of a project there; it begins with what lies next to it, else at home. */
export function FolderPicker({ machine = null, beside, onChosen = () => {}, onFolder, onClose }: { /** The folder itself is wanted, by its path, and becomes no project. */ onFolder?: (path: string) => void; /** Null: this one. */ machine?: Machine | null; beside?: string; onChosen?: (project: Project) => void; /** Left out: there is nothing to go back to. */ onClose?: () => void }) {
  const [path, setPath] = useState<string | null>(beside?.replace(/[\\/][^\\/]+[\\/]?$/, '') || null);
  const [trouble, setTrouble] = useState<string | null>(null);
  const [fetches, setFetches] = useState(false);
  const way = (where: `/api/${string}`) => wayOn(machine?.id ?? null, where);
  const { value: here, error } = useAsked(FoldersSchema, way(`/api/folders${path === null ? '' : `?path=${encodeURIComponent(path)}`}`));
  const open = (to: string) => { setTrouble(null); setPath(to); };
  const choose = async () => {
    if (onFolder) return onFolder(here!.path);
    try {
      const { project } = await ask(ProjectAddedSchema, way('/api/projects'), { method: 'POST', body: { kind: 'folder', path: here!.path } });
      if (project) onChosen(project);
    } catch (failure) {
      setTrouble((failure as Error).message);
    }
  };
  return (
    <section className="folder-picker" aria-label={machine ? t('frame.chooseFolderOn', { machine: machine.name }) : t('frame.chooseFolder')}>
      <header>
        <Button icon={CornerLeftUp} hint={t('frame.folderUp')} off={!here?.parent} onPress={() => open(here!.parent!)} />
        {here ? <Breadcrumb steps={crumbsOf(here.path, open, here.home)} /> : <code>…</code>}
        {machine && <span className="on-machine"><bdi>{t('list.onMachine', { machine: machine.name })}</bdi></span>}
        {desktop && !machine && <Button icon={FolderSearch} hint={t('frame.systemFolder')} onPress={async () => { const chosen = await desktop!.chooseFolder(); if (chosen) open(chosen); }} />}
      </header>
      {(error ?? trouble) && <Notice level="trouble">{trouble ?? error!.message}</Notice>}
      {fetches && here ? <Suspense><FetchRepository parent={here.path} folder={short(here.path, here.home)} onChosen={onChosen} onBack={() => setFetches(false)} /></Suspense> : (
      <>
      <div className="folders">
        {here?.folders.filter(({ hidden }) => !hidden).map((folder) => (
          <Row key={folder.path} lead={folder.repository ? <FolderGit2 /> : <Folder />} name={folder.name} end={folder.closed ? t('frame.folderClosed') : undefined} onPress={folder.closed ? undefined : () => open(folder.path)} />
        ))}
        {here && here.folders.length === 0 && <p className="hollow">{t('frame.noFolders')}</p>}
        {here?.more && <p className="hollow">{t('frame.moreFolders')}</p>}
      </div>
      <footer>
        {/* shortcut: only on this computer; for another one its progress would have to come over its line. */}
        {!machine && !onFolder && <Button kind="bare" label={t('frame.fromAddress')} off={!here} onPress={() => setFetches(true)} />}
        {onClose && <Button kind="bare" label={t('frame.leaveIt')} onPress={onClose} />}
        <Button label={t('frame.thisFolder')} off={!here} onPress={choose} />
      </footer>
      </>
      )}
    </section>
  );
}
