import { useMemo } from 'react';
import { CodeBlock } from '../chat/code.tsx';
import { Prose } from '../chat/markdown.tsx';
import { Output } from '../chat/output.tsx';
import { ShownPage } from '../chat/shown-page.tsx';
import { Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { number, t } from '../words/words.ts';
import type { FilesDesk, Tab } from './desk.ts';
import { notebookOf, type Gave } from './notebook.ts';
import { PagePlace, picturesFrom } from './page-place.tsx';
import { useWhole } from './whole.ts';
import './notebook-view.css';

/** A Jupyter notebook to read: its words, its code and what came of it when it was last run. Nothing is run here. */
export function NotebookView({ desk, tab }: { desk: FilesDesk; tab: Tab }) {
  const { text, error } = useWhole(desk, tab);
  const book = useMemo(() => (text === null ? null : notebookOf(text)), [text]);
  if (error) return <Nothing name={t('file.cannotShow')}>{error}</Nothing>;
  if (text === null) return null;
  if (!book) return <Nothing name={t('file.noNotebook')} act={<Button label={t('file.seeSource')} onPress={() => desk.show(tab.path, 'source')} />} />;
  if (book.cells.length === 0) return <Nothing name={t('change.emptyFile')} />;
  return (
    <PagePlace of={desk.of} path={tab.path}>
      <div className="notebook" tabIndex={-1}>
        {book.cells.map((cell, at) =>
          cell.is === 'code' ? (
            <section key={at} aria-label={cell.turn === null ? t('file.notRun') : t('file.cell', { count: cell.turn })}>
              <small aria-hidden="true">{cell.turn === null ? '' : number(cell.turn)}</small>
              {cell.text.trim() && <CodeBlock text={cell.text} language={book.language} />}
              {cell.gave.map((one, index) => <What key={index} gave={one} />)}
            </section>
          ) : <section key={at}>{cell.is === 'raw' ? <CodeBlock text={cell.text} /> : <Prose fromFile text={picturesFrom(tab.path, cell.text)} />}</section>)}
      </div>
    </PagePlace>
  );
}

function What({ gave }: { gave: Gave }) {
  if (gave.is === 'words') return <Prose fromFile text={gave.text} />;
  if (gave.is === 'picture') return <img src={gave.src} alt={gave.name || t('file.picture')} />;
  if (gave.is === 'page') return <>{gave.text && <Output output={{ text: gave.text }} itemId="" isLive={false} />}<ShownPage html={gave.html} /></>;
  return <div data-trouble={gave.is === 'trouble' || undefined}><Output output={{ text: gave.text }} itemId="" isLive={false} /></div>;
}
