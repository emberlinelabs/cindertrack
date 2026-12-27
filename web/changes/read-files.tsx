import { useCallback, useImperativeHandle, useRef, useState, type Ref } from 'react';
import { putBehind } from '../chat/draft.ts';
import { useDevice } from '../frame/device.ts';
import { useKept } from '../frame/kept.ts';
import { tell } from '../list/way-back.ts';
import { forBrowser } from '../live/key.ts';
import { t } from '../words/words.ts';
import { DiffList, FileCounts, isLong, type OneFile } from './diff-list.tsx';
import type { Diffs } from './diffs.ts';
import { useFileActs } from './file-acts.ts';
import { setRemarks, useRemarks, wordsOf, type Remark } from './remarks.ts';

interface ReadFilesProps {
  of: { projectId: string; chatId: string };
  /** What is read: its remarks and folds are kept under this. */
  id: string;
  files: OneFile[];
  diffs: Diffs;
  /** Where the repository lies, and the part of it that this project is. */
  top: string;
  within: string;
  isWide: boolean;
  pictureOf: (file: OneFile, side: 'old' | 'new') => string;
  /** Stands before remarks that go into the chat. */
  heading: string;
  /** Goes to a file from outside the list. */
  goTo?: Ref<(path: string) => void>;
}

/** Files with their differences, to be read and remarked on: nothing here can be committed or discarded. */
export function ReadFiles({ of, id, files, diffs, top, within, isWide, pictureOf, heading, goTo: outside }: ReadFilesProps) {
  const [folds, setFolds] = useKept<Record<string, boolean>>(`changes folds ${id}`, {});
  const isFolded = useCallback((file: OneFile) => folds[file.path] ?? isLong(file), [folds]);
  const { chatId } = of;
  const [canPair] = useDevice('changes-two-columns', true);
  const [isWrapped] = useDevice('changes-wrap', true);
  const goTo = useRef<(path: string) => void>(() => {});
  const [at, setAt] = useState<string | null>(null);
  const remarks = useRemarks(id);
  const change = useCallback((work: (now: Remark[]) => Remark[]) => setRemarks(id, work), [id]);
  const send = (some: Remark[]) => {
    putBehind(chatId, `${heading}\n${wordsOf(some, t('change.oldLine'))}`);
    const gone = new Set(some.map((one) => one.id));
    change((now) => now.filter((one) => !gone.has(one.id)));
    tell(() => t('change.sent', { count: some.length }), async () => change((now) => [...now, ...some]));
  };
  const visit = (path: string) => {
    const file = files.find((one) => one.path === path);
    if (file && isFolded(file)) setFolds({ ...folds, [path]: false });
    requestAnimationFrame(() => goTo.current(path));
  };
  useImperativeHandle(outside, () => visit);
  const menuOf = useFileActs(of, { top, within });
  return (
    <>
      <ul className="changed-files" aria-label={t('change.files')}>
        {files.map((file) => {
          const cut = file.path.lastIndexOf('/') + 1;
          return (
            <li key={file.path} data-at={file.path === at || undefined}>
              <button type="button" className="to-file" title={file.path} onClick={() => visit(file.path)}>
                <bdi>{file.path.slice(cut)}</bdi><small><bdi>{file.path.slice(0, Math.max(0, cut - 1))}</bdi></small>
              </button>
              <FileCounts added={file.added} removed={file.removed} />
            </li>
          );
        })}
      </ul>
      <DiffList
        files={files} diffs={diffs} isFolded={isFolded} onFold={(path, is) => setFolds({ ...folds, [path]: is })} isPaired={canPair && isWide}
        remarks={remarks} onRemarks={change} onSend={send} menuOf={menuOf} pictureOf={(file, side) => forBrowser(pictureOf(file, side))} onAt={setAt} goTo={goTo}
      />
    </>
  );
}
