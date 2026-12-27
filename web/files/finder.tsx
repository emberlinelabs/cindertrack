import { File, Folder } from 'lucide-react';
import { useDeferredValue, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import type { Mark, NameHit, SearchOver, TextHit } from '../../protocol/files.ts';
import { useKept } from '../frame/kept.ts';
import { noLine } from '../live/connection.ts';
import type { FilesOf } from '../live/looks.ts';
import { askCore, linesOf, wayTo } from '../panels/ask-core.ts';
import { Seek } from '../panels/seek.tsx';
import { Choice } from '../parts/choice.tsx';
import { said as inWords, t } from '../words/words.ts';
import { folderOf, nameOf, type Where } from './desk.ts';
import { isEnoughToFind } from '../../protocol/plain.ts';
import { visible } from '../../protocol/visible.ts';
import { markedIn, piecesOf } from './match.ts';
import './finder.css';

type By = 'name' | 'text';
interface Hit {
  key: string;
  path: string;
  isFolder: boolean;
  where?: Where;
  words: ReactNode;
  beside: ReactNode;
}
interface Found {
  of: string;
  hits: Hit[];
  /** Something to know about it: that it is not all, or that nothing is there to look with. */
  said: string | null;
  isDone: boolean;
}

const pause = 300;
const Marked = ({ text, marks }: { text: string; marks: Mark[] }) => piecesOf(text, marks).map((piece, index) => (piece.found ? <mark key={index}>{visible(piece.text, true)}</mark> : visible(piece.text, true)));

const nameHit = ({ path, kind, marks }: NameHit): Hit => {
  const from = path.lastIndexOf('/') + 1;
  const inName = marks.flatMap(([a, b]): Mark[] => (b > from ? [[Math.max(a, from) - from, b - from]] : []));
  const before = marks.flatMap(([a, b]): Mark[] => (a < from ? [[a, Math.min(b, from)]] : []));
  return { key: path, path, isFolder: kind === 'folder', words: <Marked text={path.slice(from)} marks={inName} />, beside: <Marked text={path.slice(0, from)} marks={before} /> };
};
const textHit = ({ path, line, column, text, marks }: TextHit): Hit => ({
  key: `${path}:${line}`, path, isFolder: false, where: { line, column }, words: <code><Marked text={text} marks={marks} /></code>, beside: `${nameOf(path)}:${line}`,
});

const words: Record<SearchOver['over'], () => string | null> = {
  all: () => null, stopped: () => null, many: () => t('file.manyHits'), time: () => t('file.outOfTime'), 'no-program': () => t('file.noProgram'),
};

/** Finds files by their name or by what is in them, over the whole project. Enter opens the marked one, the best at first. */
export function Finder({ of, onOpen, onClose }: { of: FilesOf; onOpen: (path: string, isFolder: boolean, where?: Where) => void; onClose: () => void }) {
  const [text, setText] = useKept(`files find ${of.projectId}`, '');
  const [by, setBy] = useKept<By>(`files find by ${of.projectId}`, 'name');
  const [found, setFound] = useState<Found>({ of: '', hits: [], said: null, isDone: true });
  const [chosen, setChosen] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const ids = useId();
  const wanted = useDeferredValue(by === 'name' ? text : text.trimEnd());
  const { projectId, chatId } = of;

  useEffect(() => {
    const isEnough = by === 'name' ? wanted.trim() !== '' : isEnoughToFind(wanted);
    if (!isEnough) return setFound({ of: wanted, hits: [], said: null, isDone: true });
    const over = new AbortController();
    const failed = (error: Error) => void (over.signal.aborted || setFound({ of: wanted, hits: [], said: error.message, isDone: true }));
    async function names(): Promise<void> {
      const { hits, complete } = await askCore<{ hits: NameHit[]; complete: boolean }>(wayTo({ projectId, chatId }, 'files/names', { find: wanted }), { signal: over.signal });
      setFound({ of: wanted, hits: hits.map(nameHit), said: complete ? null : t('file.namesIncomplete'), isDone: true });
    }
    async function texts(): Promise<void> {
      const hits: Hit[] = [];
      let drawnAt = 0;
      for await (const line of linesOf<TextHit | SearchOver>(wayTo({ projectId, chatId }, 'files/texts', { find: wanted }), over.signal)) {
        if ('over' in line) return setFound({ of: wanted, hits, said: words[line.over](), isDone: true });
        hits.push(textHit(line));
        // As they come, but not once for each.
        if (performance.now() - drawnAt < 100) continue;
        drawnAt = performance.now();
        setFound({ of: wanted, hits: [...hits], said: null, isDone: false });
      }
      // It broke off before it said that it is over.
      if (!over.signal.aborted) setFound({ of: wanted, hits, said: inWords(noLine.text), isDone: true });
    }
    const timer = setTimeout(() => (by === 'name' ? names() : texts()).catch(failed), by === 'name' ? 40 : pause);
    return () => {
      clearTimeout(timer);
      over.abort();
    };
  }, [projectId, chatId, wanted, by]);

  const { hits, said, isDone } = found;
  const at = markedIn(hits.map(({ key }) => ({ path: key })), chosen);
  const open = (hit: Hit | undefined) => hit && onOpen(hit.path, hit.isFolder, hit.where);
  const go = (to: number) => {
    const hit = hits[Math.max(0, Math.min(to, hits.length - 1))];
    setChosen(hit?.key ?? null);
    const row = list.current?.children[hits.indexOf(hit!)] as HTMLElement | undefined;
    if (!row) return;
    const { offsetTop: top, offsetHeight: height } = row;
    const { scrollTop, clientHeight } = list.current!;
    if (top < scrollTop) list.current!.scrollTop = top;
    else if (top + height > scrollTop + clientHeight) list.current!.scrollTop = top + height - clientHeight;
  };
  return (
    <div className="file-finder">
      <Seek
        name={t(by === 'name' ? 'file.findName' : 'file.findText')} value={text} onChange={(next) => { setText(next); setChosen(null); }} onClose={onClose} marked={hits[at] ? `${ids}-${at}` : undefined}
        onKeyDown={(event) => {
          const steps: Record<string, () => void> = { ArrowDown: () => go(at + 1), ArrowUp: () => go(at - 1), PageDown: () => go(at + 10), PageUp: () => go(at - 10), Enter: () => open(hits[at]) };
          if (!steps[event.key]) return;
          event.preventDefault();
          steps[event.key]!();
        }}
      />
      <div className="by"><Choice<By> name={t('file.findBy')} value={by} onChange={setBy} options={[{ value: 'name', label: t('file.byName') }, { value: 'text', label: t('file.byText') }]} /></div>
      <ul ref={list} role="listbox" aria-label={t('frame.found')}>
        {hits.map((hit, index) => (
          <li key={hit.key} id={`${ids}-${index}`} role="option" aria-selected={index === at} onClick={() => open(hit)}>
            {by === 'name' && <span className="lead">{hit.isFolder ? <Folder /> : <File />}</span>}
            <span className="words">{hit.words}</span>
            <small>{by === 'name' ? hit.beside || folderOf(hit.path) : hit.beside}</small>
          </li>
        ))}
      </ul>
      <p role="status">{said ?? (isDone && hits.length === 0 && found.of.trim().length > (by === 'text' ? 1 : 0) ? t('frame.nothingFound') : by === 'text' && isDone && hits.length > 0 ? t('file.ignoredLeftOut') : '')}</p>
    </div>
  );
}
