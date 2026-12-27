import { useEffect, useState } from 'react';
import type { Packed } from '../../protocol/files.ts';
import { askCore, wayTo } from '../panels/ask-core.ts';
import { Nothing } from '../panels/head.tsx';
import { facts, moment, t } from '../words/words.ts';
import { DownloadLink, sizeOf } from './file-view.tsx';
import type { FilesDesk, Tab } from './desk.ts';
import type { Rows } from './sheet.ts';
import { Sheet } from './sheet-view.tsx';

/** What lies in an archive, read from its own list. Nothing is unpacked. */
export function PackedView({ desk, tab: { path, opened } }: { desk: FilesDesk; tab: Tab }) {
  const [known, setKnown] = useState<{ of: unknown; rows: Rows | null; count: number; error: string } | null>(null);
  useEffect(() => {
    const over = new AbortController();
    askCore<Packed>(wayTo(desk.of, 'files/packed', { path }), { signal: over.signal }).then(
      ({ entries, count }) => setKnown({ of: opened, rows: rowsOf(entries), count, error: '' }),
      (error: Error) => void (over.signal.aborted || setKnown({ of: opened, rows: null, count: 0, error: error.message })),
    );
    return () => over.abort();
  }, [desk, path, opened]);
  if (known?.of !== opened) return <p className="sheet-wait" aria-busy>{t('file.reading')}</p>;
  const { rows, count, error } = known!;
  if (!rows) return <Nothing name={t('file.cannotShow')} act={<DownloadLink of={desk.of} path={path} />}>{error}</Nothing>;
  if (count === 0) return <Nothing name={t('file.empty')} />;
  return (
    <Sheet
      rows={rows} name={path} widest={80}
      foot={<><span>{facts(t('file.count', { count }), sizeOf(opened!.size), count > rows.count - 1 && t('file.firstOnes', { count: rows.count - 1 }))}</span><DownloadLink of={desk.of} path={path} /></>}
    />
  );
}

const rowsOf = (entries: Packed['entries']): Rows => ({
  count: entries.length + 1,
  cells(at) {
    if (at === 0) return [t('file.name'), t('file.size'), t('file.changedAt')];
    const { name, size, at: time, isLocked } = entries[at - 1]!;
    return [name, name.endsWith('/') ? '' : isLocked ? facts(sizeOf(size), t('file.locked')) : sizeOf(size), time ? moment(Date.parse(time)) : ''];
  },
});
