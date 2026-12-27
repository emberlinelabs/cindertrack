import { Copy, MessageSquarePlus } from 'lucide-react';
import { useCallback, useMemo, type ReactNode } from 'react';
import type { FileDiff } from '../../protocol/git.ts';
import { copy } from '../chat/copy.tsx';
import { putBehind } from '../chat/draft.ts';
import { askCore } from '../panels/ask-core.ts';
import { About, Back, Head, Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { useAnswer } from './answer.ts';
import { useFolderChanges } from './changes-here.ts';
import { FileCounts, sumOf, type OneFile } from './diff-list.tsx';
import { createDiffs } from './diffs.ts';
import type { MoreProps } from './more.tsx';
import { ReadFiles } from './read-files.tsx';
import { useIsWide } from './wide.ts';
import { stopOf } from './stuck.ts';
import './page.css';
import './history.css';

interface CommitPageProps extends Pick<MoreProps, 'of' | 'wayOf'> {
  id: string;
  name: string;
  about: ReactNode;
  /** What was put aside is kept as a commit too, but nobody wrote its words and nobody needs its number. */
  isKept?: boolean;
  acts?: ReactNode;
  children?: ReactNode;
  onBack: () => void;
}

/** One commit against the one before it: its words, its files and their differences. */
export function CommitPage({ of, wayOf, id, name, about, isKept = false, acts, children, onBack }: CommitPageProps) {
  const { chatId } = of;
  const changes = useFolderChanges(of).changes;
  const { top, within } = changes?.state === 'here' ? changes : { top: '', within: '' };
  const { answer, error, again } = useAnswer<{ message: string; files: Omit<OneFile, 'conflict' | 'mark'>[] }>(of, wayOf(`history/${id}`), { watched: false });
  const files = useMemo(() => (answer?.files ?? []).map((file): OneFile => ({ ...file, conflict: false, mark: id })), [answer, id]);
  const diffs = useMemo(() => createDiffs({
    async diff(path, from) {
      const { files: [file], end } = await askCore<{ files: FileDiff[]; end: number | null }>(wayOf('diff', { path, from: from ?? undefined, commit: id }));
      return { file: file ?? null, end };
    },
    lines: async (path, first, last) => (await askCore<{ lines: string[] }>(wayOf('lines', { path, commit: id, first, last }))).lines,
  }), [wayOf, id]);
  const [isWide, page] = useIsWide(900);
  const pictureOf = useCallback((file: OneFile, side: 'old' | 'new') => wayOf('picture', { path: file.path, from: file.from ?? undefined, side, commit: id }), [wayOf, id]);
  const words = answer?.message.slice(answer.message.split('\n', 1)[0]!.length).trim();
  return (
    <div className="panel-page changes-page commit-page" ref={page}>
      <Head>
        <Back name={name} hint={t('frame.back')} onBack={onBack} />
        <About>{files.length > 0 && <><span>{t('file.count', { count: files.length })}</span><FileCounts {...sumOf(files)} /></>}</About>
        {!isKept && <Button kind="bare" icon={MessageSquarePlus} hint={t('panel.intoChat')} onPress={() => putBehind(chatId, t('change.inCommit', { name, commit: id.slice(0, 8) }))} />}
        {!isKept && <Button kind="bare" icon={Copy} hint={t('change.copyId')} onPress={() => void copy(id)} />}
        {acts}
      </Head>
      <p className="commit-facts">{about}{!isKept && <>, <code>{id.slice(0, 8)}</code></>}</p>
      {children}
      {!isKept && words && <p className="commit-words wrote"><bdi>{words}</bdi></p>}
      {error && <Nothing name={t('change.cannotRead')} act={<Button label={t('state.tryAgain')} onPress={again} />}>{stopOf(error).text}</Nothing>}
      {answer && files.length === 0 && <Nothing name={t('change.emptyCommit')} />}
      {files.length > 0 && <ReadFiles of={of} id={id} files={files} diffs={diffs} top={top} within={within} isWide={isWide} pictureOf={pictureOf} heading={t('change.inCommit', { name, commit: id.slice(0, 8) })} />}
    </div>
  );
}
