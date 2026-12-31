import { Bot, Braces, ChevronRight, Eye, Globe, Hammer, ListChecks, Pencil, Search, SquareArrowOutUpRight, Terminal, Wrench, X, type LucideIcon } from 'lucide-react';
import { memo, useState, type ReactNode } from 'react';
import type { Act } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { movedOn, workedIn, type Pause } from '../../protocol/worked.ts';
import { Button } from '../parts/button.tsx';
import { Counts } from '../parts/counts.tsx';
import { number, t, took } from '../words/words.ts';
import { useOverSsh } from '../live/machines.ts';
import { codeOf, fieldsOf, gistOf, howCut, isOfFiles, lineOf, ownOf } from './act-words.ts';
import { useChatPlace, type Shown } from './chat-place.tsx';
import { Mark } from '../parts/mark.tsx';
import { Clock } from './clock.tsx';
import { CodeBlock } from './code.tsx';
import { CopyButton } from './copy.tsx';
import { DiffView } from './diff-view.tsx';
import type { Entry } from './entries.ts';
import { linesOf, filesOf } from './files.ts';
import { fileAddress, folderOf, languageOf, leadsTo, nameOf, within } from './links.ts';
import { OpenedPages } from './opened-pages.tsx';
import { Output, Reading } from './output.tsx';
import { whyFailed } from './printed.ts';
import { shortOf } from './short-command.ts';
import { Summed } from './summed.tsx';
import './act-row.css';

type ActRow = ItemOf<'act'>;
const icons: Record<Act['kind'], LucideIcon> = { run: Terminal, read: Eye, change: Pencil, search: Search, fetch: Globe, helper: Bot, plan: ListChecks, other: Wrench };

/** The line of an act or of several: a mark, what was done, and behind it what one looks up. Pressed, it opens. `quiet`: it went well, and is the second line of the words over it. */
export function ActLine(props: { icon: ReactNode; children: ReactNode; end?: ReactNode; isOpen: boolean; onOpen(): void; tone?: 'failed' | 'live' | 'quiet' | undefined }) {
  const { icon, children, end, isOpen, onOpen, tone } = props;
  return (
    <button type="button" className="act-line" aria-expanded={isOpen} data-tone={tone} onClick={onOpen}>
      {icon}
      <span className="said-of">{children}</span>
      <span className="end">{end}</span>
      {tone === 'quiet' && <ChevronRight className="small" aria-hidden />}
    </button>
  );
}

/** An act that began, with what is being done, was done or was tried, in words. */
function Sentence({ row, waits = false, inRun = false }: { row: ActRow; waits?: boolean; inRun?: boolean }) {
  const { act, state } = row.body;
  const { folder } = useChatPlace();
  const { before, what, after, isCode, where } = lineOf(row, waits, inRun ? undefined : { folder });
  // The sign before it says that it is a command, and what stands behind it how it ended.
  if (what && (act.kind === 'run' || codeOf(act)) && !waits && state !== 'running' && (inRun || state !== 'ok')) return <><code dir="ltr">{what}</code>{where && <span className="gist">{where}</span>}</>;
  return (
    <>
      {waits ? <span className="waits">{before}</span> : before}
      {isCode ? <code dir="ltr">{what}</code> : <bdi>{what}</bdi>}
      {after}
    </>
  );
}

/** What took less is no news between the words of an agent. */
const longToTell = 10_000;

function End({ entry: { waits, tries, turn }, row }: { entry: Extract<Entry, { kind: 'row' }>; row: ActRow }) {
  const { act, state, output, endedAt } = row.body;
  const { pauses } = turn;
  const lines = act.kind === 'change' ? linesOf(filesOf(act.files)) : null;
  const code = output?.exitCode;
  const lasted = act.kind === 'change' || endedAt === null ? 0 : workedIn(row.at, endedAt, pauses);
  return (
    <>
      {tries > 0 && <span>{t('act.again', { count: tries + 1 })}</span>}
      {state === 'failed' && <span className="why">{t('act.failed')}{code ? `, ${t('act.exit', { code: String(code) })}` : ''}</span>}
      {state === 'refused' && <span className="why">{t('act.isRefused')}</span>}
      {state === 'lost' && <span>{howCut(turn.row)}</span>}
      {lines && state !== 'failed' && <Counts added={lines.added} removed={lines.removed} />}
      {state === 'running' ? !waits && <Clock since={movedOn(row.at, pauses)} /> : lasted >= longToTell && <time>{took(lasted)}</time>}
    </>
  );
}

export const Acting = memo(function Acting({ entry, isOpen, onOpen }: { entry: Extract<Entry, { kind: 'row' }>; isOpen: boolean; onOpen(): void }) {
  const row = entry.item as ActRow;
  const { act, state, output } = row.body;
  const code = codeOf(act);
  const Icon = state === 'failed' || state === 'refused' ? X : icons[code ? 'run' : act.kind];
  const why = !isOpen && state === 'failed' && output?.text ? whyFailed(output.text) : null;
  return (
    <div className="act-row">
      <ActLine
        icon={state === 'running' && !entry.waits && !entry.inRun ? <Mark state="working" /> : <Icon aria-hidden />}
        isOpen={isOpen}
        onOpen={onOpen}
        tone={state === 'failed' ? 'failed' : state === 'running' ? 'live' : state === 'ok' && !entry.inRun ? 'quiet' : undefined}
        end={<End entry={entry} row={row} />}
      >
        <Sentence row={row} waits={entry.waits} inRun={entry.inRun} />
        {act.kind === 'other' && !code && <span className="gist"> <bdi>{gistOf(act.input, ownOf(act) !== null)}</bdi></span>}
        {act.kind === 'search' && act.where && <span className="gist"> {t('act.in', { where: nameOf(act.where) })}</span>}
      </ActLine>
      {why && <p className="why-line" dir="ltr">{why}</p>}
      {/* Those of a run stand under its line. */}
      {!entry.inRun && <><Made acts={[row]} /><OpenedPages acts={[row]} /></>}
      {isOpen && <div className="inside"><There act={act} /><Inside row={row} />{act.kind !== 'run' && <Raw act={act} />}</div>}
    </div>
  );
});

/** On which computer it was done, where that is not the one the agent runs on. */
function There({ act }: { act: Act }) {
  const over = useOverSsh(useChatPlace().projectId);
  return over && isOfFiles(act) && <p className="note"><bdi>{t('list.onMachine', { machine: over.name })}</bdi></p>;
}

/** The act as its agent told it, for whoever wants every one of its parameters. Of a command that is the line itself. */
function Raw({ act }: { act: Act }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <div className="raw">
      <Button kind="bare" icon={Braces} label={t(isOpen ? 'act.rawHide' : 'act.raw')} onPress={() => setOpen(!isOpen)} />
      {isOpen && <CodeBlock text={JSON.stringify(act.kind === 'other' ? act.input : act, null, 2) ?? ''} language="json" />}
    </div>
  );
}

/** So many pictures of a run are seen; the others stand behind the last of them. */
const mostTiles = 5;
/** Pictures an act gave are seen without opening it; those of several acts are small, each once. */
function Made({ acts, isSmall = false }: { acts: ActRow[]; isSmall?: boolean }) {
  const place = useChatPlace();
  const all = acts.flatMap(({ body }) => body.output?.pictures ?? []).map(({ path, name }): Shown => ({ src: fileAddress(place, path), name }));
  const pictures = [...new Map(all.map((picture) => [picture.src, picture])).values()];
  if (pictures.length === 0) return null;
  const seen = isSmall && pictures.length > mostTiles ? pictures.slice(0, mostTiles - 1) : pictures;
  return (
    <div className="made" data-small={isSmall || undefined}>
      {seen.map((picture, index) => (
        <button key={picture.src} type="button" aria-label={picture.name} onClick={() => place.openPicture(pictures, index)}>
          <img src={picture.src} alt={picture.name} loading="lazy" decoding="async" />
        </button>
      ))}
      {seen.length < pictures.length && <button type="button" onClick={() => place.openPicture(pictures, seen.length)}><bdi dir="ltr">+{number(pictures.length - seen.length)}</bdi></button>}
    </div>
  );
}

/** A path one can press, with what stands beside its name. */
export function FileName({ path, line, children }: { path: string; line?: number | undefined; children?: ReactNode }) {
  const { folder, fileAt } = useChatPlace();
  return (
    <p className="act-file">
      <a href={fileAt(path, line)}><bdi>{nameOf(path)}</bdi><span><bdi>{folderOf(path, folder)}</bdi></span></a>
      {children}
    </p>
  );
}

/** The way to a file whose name stands already. */
function OpenFile({ path }: { path: string }) {
  const { folder, fileAt } = useChatPlace();
  const name = t('act.open', { what: within(path, folder) });
  const address = fileAt(path);
  return address && <a className="open-file" href={address} aria-label={name} title={name}><SquareArrowOutUpRight aria-hidden /></a>;
}

/** What went in and what came out. */
function Inside({ row }: { row: ActRow }) {
  const { folder } = useChatPlace();
  const { act, state, output } = row.body;
  const isLive = state === 'running';
  switch (act.kind) {
    case 'run':
      return (
        <>
          {act.note && <p className="note"><bdi>{act.note}</bdi></p>}
          {/* A short one stands whole in the line over this, unless that says it in our words. */}
          {act.command.length > 40 || shortOf(act.command).said !== act.command.trim() || ownOf(act) || act.command.includes('\n') ? <CodeBlock text={act.command} language="bash" isCommand /> : act.command && <CopyButton text={act.command} label={t('chat.copyCommand')} />}
          {act.folder && act.folder !== folder && <p className="note">{t('act.in', { where: within(act.folder, folder) })}</p>}
          <Output itemId={row.itemId} output={output} isLive={isLive} isWell={state === 'ok'} />
        </>
      );
    case 'read':
      return (
        <>
          <FileName path={act.path} line={act.from}>
            {act.from !== undefined && <span>{act.to === undefined ? t('act.fromLine', { from: String(act.from) }) : t('act.lines', { from: String(act.from), to: String(act.to) })}</span>}
          </FileName>
          {state === 'ok' && !output?.pictures?.length ? <Reading output={output} language={languageOf(act.path)} /> : <Output itemId={row.itemId} output={output} isLive={isLive || !!output?.pictures?.length} />}
        </>
      );
    case 'change':
      return (
        <>
          {act.files.map((file) => (
            <div key={file.path} className="file">
              {/* The line over this names a single one. */}
              {act.files.length === 1 && file.diff ? <OpenFile path={file.path} /> : <FileName path={file.path}>{file.added !== undefined && file.removed !== undefined && act.files.length > 1 && <Counts added={file.added} removed={file.removed} />}</FileName>}
              {file.diff && <DiffView path={file.path} diff={file.diff} />}
            </div>
          ))}
          {state === 'failed' && <Output itemId={row.itemId} output={output} isLive={false} />}
        </>
      );
    case 'fetch': {
      const place = leadsTo(act.address);
      return (
        <>
          <p className="note" dir="ltr">{place ? <a href={place.href} target="_blank" rel="noopener noreferrer">{act.address}</a> : act.address}</p>
          <Output itemId={row.itemId} output={output} isLive={isLive} />
        </>
      );
    }
    case 'other': {
      const code = codeOf(act);
      const fields = code ? [] : fieldsOf(act.input);
      return (
        <>
          {code && <CodeBlock text={code.text} language={code.language} />}
          {fields.length > 0 && <dl>{fields.map(({ name, value }) => <div key={name}><dt>{name}</dt><dd><bdi>{value}</bdi></dd></div>)}</dl>}
          <Output itemId={row.itemId} output={output} isLive={isLive} />
        </>
      );
    }
    default:
      return (
        <>
          {act.kind === 'search' && <p className="note"><code>{act.query}</code> {act.where && t('act.in', { where: within(act.where, folder) })}</p>}
          <Output itemId={row.itemId} output={output} isLive={isLive} />
        </>
      );
  }
}

/** Several acts in a row, in one line. */
export const Run = memo(function Run({ entry, onOpen }: { entry: Extract<Entry, { kind: 'run' }>; onOpen(): void }) {
  const { part: { items, failed, now: last }, isOpen } = entry;
  // One that waits for a yes stands in its card, right under this.
  const now = last && !entry.turn.waits.has(last.itemId) ? last : undefined;
  const acts = items.filter((item): item is ActRow => item.kind === 'act');
  const over = acts.filter(({ body }) => body.state !== 'running');
  // What the person refused is no fault of anybody.
  const broken = failed.filter(({ body }) => body.state === 'failed').length;
  const lost = acts.findLast(({ body }) => body.state === 'lost');
  const lasted = items.some((item) => item.kind === 'ask') ? 0 : timeOf(acts, entry.turn.pauses);
  const lines = linesOf(filesOf(acts.flatMap(({ body }) => (body.act.kind === 'change' && body.state === 'ok' ? body.act.files : []))));
  const { folder } = useChatPlace();
  if (!now && over.length === 0) return null;
  // What the line leaves out beside other work (`sumOf`) is not in its sign either.
  const [kind, ...otherKinds] = [...new Set(acts.map(({ body: { act } }) => (codeOf(act) ? 'run' : act.kind)))].filter((one, _, all) => all.length === 1 || (one !== 'search' && one !== 'plan'));
  const Icon = failed.length > 0 ? X : kind && otherKinds.length === 0 ? icons[kind] : Hammer;
  return (
    <div className="act-row">
      <ActLine
        icon={now ? <Mark state="working" /> : <Icon aria-hidden />}
        isOpen={isOpen}
        onOpen={onOpen}
        tone={now ? 'live' : broken > 0 ? 'failed' : failed.length === 0 && !lost ? 'quiet' : undefined}
        end={
          <>
            {/* One is named in the line already, unless that tells what runs; and what other acts changed is nothing of that. */}
            {broken > (now ? 0 : 1) && <span className="why">{t('act.wrong', { count: broken })}</span>}
            {!now && lines && (lines.added > 0 || lines.removed > 0) && <Counts added={lines.added} removed={lines.removed} />}
            {now ? <Clock since={movedOn(now.at, entry.turn.pauses)} /> : lasted >= longToTell && <time>{took(lasted)}</time>}
          </>
        }
      >
        {now ? <Sentence row={now} /> : <Summed acts={over} folder={folder} />}
      </ActLine>
      <Made acts={acts} isSmall />
      <OpenedPages acts={acts} />
    </div>
  );
});

/** Acts that ran side by side count once, and the time between them not at all. */
function timeOf(acts: ActRow[], pauses: readonly Pause[]): number {
  let [sum, until] = [0, 0];
  for (const { at, body: { endedAt } } of acts.toSorted((a, b) => a.at - b.at)) {
    if (endedAt === null || endedAt <= until) continue;
    sum += workedIn(Math.max(at, until), endedAt, pauses);
    until = endedAt;
  }
  return sum;
}
