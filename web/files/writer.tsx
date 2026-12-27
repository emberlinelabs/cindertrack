import { useEffect, useState } from 'react';
import type { Written } from '../../protocol/git.ts';
import { useFolderChanges, useGitWay } from '../changes/changes-here.ts';
import { go } from '../frame/place.ts';
import { useNames } from '../goals/names.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore } from '../panels/ask-core.ts';
import { Button } from '../parts/button.tsx';
import { facts, moment, t } from '../words/words.ts';
import type { FilesDesk, Tab } from './desk.ts';

/** Who wrote the line the cursor is on: the agent that was seen to write it, else what Git says. Read from the disk, so only while all is saved. */
export function WriterLine({ desk, of, tab, onMove }: { desk: FilesDesk; of: Required<FilesOf>; tab: Tab; /** Calls back whenever the cursor may stand somewhere else. */ onMove: (moved: () => void) => () => void }) {
  const { path, save, opened } = tab;
  const wayOf = useGitWay(of);
  const { changes } = useFolderChanges(of);
  const within = changes?.state === 'here' ? changes.within : null;
  const isSaved = save.is === 'saved';
  const nameOf = useNames();
  const [known, setKnown] = useState<{ of: string; written: Written | null; error: string } | null>(null);
  const [line, setLine] = useState(1);
  useEffect(() => {
    const look = () => {
      const state = desk.editorOf(path)?.view.state;
      if (state) setLine(state.doc.lineAt(state.selection.main.head).number);
    };
    look();
    return onMove(look);
  }, [desk, path, opened, onMove]);
  useEffect(() => {
    if (within === null || !isSaved) return;
    const over = new AbortController();
    askCore<Written>(wayOf('writers', { path: within + path }), { signal: over.signal }).then(
      (written) => setKnown({ of: path, written, error: '' }),
      (error: Error) => void (over.signal.aborted || setKnown({ of: path, written: null, error: error.message })),
    );
    return () => over.abort();
    // `changes` is another one after each commit and each edit.
  }, [wayOf, within, path, isSaved, changes]);

  const { written = null, error = '' } = known?.of === path ? known : {};
  const run = written?.runs.find((one) => line >= one.line && line < one.line + one.count);
  const writer = run?.writer === undefined ? undefined : written!.writers[run.writer];
  const commit = run && !/^0+$/.test(run.commit) ? written!.commits[run.commit] : undefined;
  const words = !isSaved ? t('file.writer.unsaved')
    : changes?.state === 'no-repository' ? t('change.noRepository')
    : error || (!written ? t('file.reading')
    : writer ? facts(writer.helper ?? nameOf(writer), moment(writer.at))
    : commit ? facts(commit.author, moment(commit.at), commit.subject)
    : t('file.writer.unknown'));
  return (
    <footer className="file-parts" role="status">
      <span>{t('file.writer.line', { line })} <bdi>{words}</bdi></span>
      {writer && writer.chatId !== of.chatId && isSaved && <Button kind="bare" label={t('file.writer.chat', { name: writer.title })} onPress={() => go({ view: 'chat', chatId: writer.chatId })} />}
    </footer>
  );
}
