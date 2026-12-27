import { useEffect, useMemo, useRef, useState } from 'react';
import type { Media, Opened } from '../../protocol/files.ts';
import { Prose } from '../chat/markdown.tsx';
import { forBrowser } from '../live/key.ts';
import type { FilesOf } from '../live/looks.ts';
import { wayTo } from '../panels/ask-core.ts';
import { Nothing } from '../panels/head.tsx';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { facts, number, t } from '../words/words.ts';
import { hasPage, isMarkdown, isNotebook, isSheet, nameOf, type FilesDesk, type Tab } from './desk.ts';
import type { Editor } from './editor.ts';
import { NotebookView } from './notebook-view.tsx';
import { PackedView } from './packed-view.tsx';
import { PagePlace, picturesFrom } from './page-place.tsx';
import { SheetView } from './sheet-view.tsx';
import './file-view.css';

const units = ['B', 'KB', 'MB', 'GB'];
export function sizeOf(bytes: number): string {
  const step = Math.min(units.length - 1, Math.floor(Math.log2(Math.max(1, bytes)) / 10));
  return `${number(bytes / 1024 ** step)} ${units[step]}`;
}

/** The address of its bytes. Another version has another one, so that a picture is drawn anew. */
export const bytesOf = (of: FilesOf, path: string, more: Record<string, string | number> = {}) => forBrowser(wayTo(of, 'files/bytes', { path, ...more }));

/** One open file, as what it is. */
export function FileView({ desk, tab }: { desk: FilesDesk; tab: Tab }) {
  const { path, opened, error, view } = tab;
  if (error && !opened) return <Nothing name={t('file.cannotOpen', { name: nameOf(path) })} act={<Button label={t('state.tryAgain')} onPress={() => desk.again(path)} />}>{error}</Nothing>;
  if (!opened) return null;
  const isPage = view === 'page' && hasPage(tab);
  const editor = desk.editorOf(path);
  if (opened.kind === 'text' || (editor && !isPage && 'source' in opened && opened.source)) {
    if (isPage && isSheet(path)) return <SheetView desk={desk} tab={tab} />;
    if (isPage && isNotebook(path)) return <NotebookView desk={desk} tab={tab} />;
    if (isPage && isMarkdown(path)) return <MarkdownPage of={desk.of} path={path} text={editor!.text()} />;
    return (
      <>
        <Said desk={desk} tab={tab} />
        {editor && <EditorPlace key={path} editor={editor} />}
        {opened.kind === 'text' && opened.part && <Parts desk={desk} opened={opened} />}
      </>
    );
  }
  if (opened.kind === 'other') {
    if (/\.(?:zip|jar|war|whl|apk|ipa|vsix|nupkg)$/i.test(path)) return <PackedView key={path} desk={desk} tab={tab} />;
    return <Nothing name={t('file.cannotShow')} act={<DownloadLink of={desk.of} path={path} />}>{sizeOf(opened.size)}</Nothing>;
  }
  return <MediaView key={path} of={desk.of} path={path} opened={opened} kind={opened.kind as Media} />;
}

export const DownloadLink = ({ of, path }: { of: FilesOf; path: string }) => <a className="download" href={bytesOf(of, path, { download: 1 })} download={nameOf(path)}>{t('file.download')}</a>;

/** What happened to the file while it stood here, and what can be done about it. */
function Said({ desk, tab: { path, save, isGone, opened } }: { desk: FilesDesk; tab: Tab }) {
  const [theirs, setTheirs] = useState<string | null>(null);
  useEffect(() => setTheirs(null), [path, save.is]);
  if (isGone) {
    return <Notice level="trouble"><p>{t('file.gone')}</p><div className="acts"><Button label={t('file.writeAgain')} onPress={async () => void (await desk.keepMine(path))} /><Button kind="bare" label={t('frame.close')} onPress={() => void desk.close(path, true)} /></div></Notice>;
  }
  if (save.is === 'failed') return <Notice level="trouble"><p>{t('file.notSaved', { why: save.text })}</p><div className="acts"><Button label={t('state.tryAgain')} onPress={() => void desk.save(path)} /></div></Notice>;
  if (save.is === 'changed') {
    return (
      <Notice level="trouble">
        <p>{t('file.changedUnder')}</p>
        <div className="acts">
          {/* Changed once more since it was looked at: what stands there now is shown. */}
          <Button label={t('file.keepMine')} onPress={async () => { if (!(await desk.keepMine(path))) setTheirs(await desk.theirs(path).catch(() => null)); }} />
          <Button label={t('file.takeTheirs')} onPress={() => desk.takeTheirs(path)} />
          <Button kind="bare" on={theirs !== null} label={t('file.seeTheirs')} onPress={async () => setTheirs(theirs === null ? await desk.theirs(path) : null)} />
        </div>
        {theirs !== null && <pre className="theirs" dir="ltr" tabIndex={0}>{theirs}</pre>}
      </Notice>
    );
  }
  if (opened?.outside) return <Notice level="info">{t('file.outside')}</Notice>;
  if (opened?.kind === 'text' && opened.encoding === 'unknown') return <Notice level="info">{t('file.unknownCoding')}</Notice>;
  return null;
}

function EditorPlace({ editor }: { editor: Editor }) {
  const place = useRef<HTMLDivElement>(null);
  useEffect(() => {
    place.current!.append(editor.dom);
    editor.shown();
    return () => {
      editor.hidden();
      editor.dom.remove();
    };
  }, [editor]);
  return <div className="editor-place" ref={place} dir="ltr" />;
}

function Parts({ desk, opened }: { desk: FilesDesk; opened: Extract<Opened, { kind: 'text' }> }) {
  const { line, next } = opened.part!;
  return (
    <footer className="file-parts">
      <span>{t('file.part', { line, size: sizeOf(opened.size) })}</span>
      <Button label={t('file.partBefore')} off={line <= 1} onPress={() => desk.turn(opened.path, 'before')} />
      <Button label={t('file.partNext')} off={!next} onPress={() => desk.turn(opened.path, 'next')} />
    </footer>
  );
}

/** The words GitHub sets over a quotation: `> [!NOTE]`. */
const callout = /^(> *)\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\] *$/gim;

function MarkdownPage({ of, path, text }: { of: FilesOf; path: string; text: string }) {
  const headings = useMemo(() => [...text.replaceAll(/^(```|~~~)[\s\S]*?^\1/gm, '').matchAll(/^#{1,3} +(.+?)#*$/gm)].map((match) => match[1]!.replaceAll(/[*_`]/g, '').trim()), [text]);
  const page = useRef<HTMLDivElement>(null);
  const words = useMemo(() => picturesFrom(path, text.replace(/^---\n[\s\S]*?\n---\n/, '').replaceAll(callout, (_, before: string, kind: string) => `${before}**${t(`file.callout.${kind.toLowerCase() as 'note'}`)}**  `)), [text, path]);
  return (
    <div className="markdown-page" ref={page} tabIndex={-1}>
      {headings.length >= 3 && (
        <nav aria-label={t('file.contents')}>
          {headings.map((name, index) => (
            <button key={index} type="button" onClick={() => {
              const heading = page.current!.querySelectorAll<HTMLElement>('.prose :is(h3, h4)')[index];
              if (heading) page.current!.scrollTop = heading.offsetTop - page.current!.offsetTop - 8;
            }}>{name}</button>
          ))}
        </nav>
      )}
      <PagePlace of={of} path={path}><Prose fromFile text={words} /></PagePlace>
    </div>
  );
}

function MediaView({ of, path, opened, kind }: { of: FilesOf; path: string; opened: Opened; kind: Media }) {
  const [pixels, setPixels] = useState('');
  const [isWhole, setWhole] = useState(false);
  const [isBroken, setBroken] = useState(false);
  const src = bytesOf(of, path, { v: `${opened.changedAt}-${opened.size}` });
  const name = nameOf(path);
  if (isBroken) return <Nothing name={t('file.cannotShow')} act={<DownloadLink of={of} path={path} />}>{sizeOf(opened.size)}</Nothing>;
  const broken = () => setBroken(true);
  return (
    <div className="media-view" data-kind={kind}>
      {kind === 'picture' && (
        <button type="button" aria-label={t(isWhole ? 'file.smaller' : 'file.larger')} data-whole={isWhole || undefined} onClick={() => setWhole(!isWhole)}>
          <img src={src} alt={name} onError={broken} onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => setPixels(`${naturalWidth} × ${naturalHeight}`)} />
        </button>
      )}
      {kind === 'sound' && <audio src={src} controls aria-label={name} onError={broken} />}
      {kind === 'film' && <video src={src} controls playsInline aria-label={name} onError={broken} />}
      {kind === 'pdf' && <iframe src={src} title={name} />}
      <p>{facts(pixels, sizeOf(opened.size))} <DownloadLink of={of} path={path} /></p>
    </div>
  );
}
