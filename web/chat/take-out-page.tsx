import { createContext, use, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Item, ItemOf } from '../../protocol/items.ts';
import { workedIn } from '../../protocol/worked.ts';
import type { CodePiece } from '../parts/code-pieces.ts';
import { highlight } from '../parts/highlight.ts';
import { facts, t, took } from '../words/words.ts';
import { howCut, sentenceOf } from './act-words.ts';
import { leadsTo } from './links.ts';
import { asWritten, canDraw, drawn, formulaIn, learnToDraw, withFormulas } from './maths.ts';
import { meantLines } from './meant-lines.ts';
import { askedIn, insideOf, type Within } from './take-out.ts';
import { turnReader, type Turn } from './turns.ts';
import look from './take-out-page.css?raw';

interface Around {
  within: Within;
  colours: Map<string, CodePiece[][] | null>;
  hasFormulas: boolean;
}
const AroundContext = createContext<Around>({ within: new Map(), colours: new Map(), hasFormulas: false });
const keyOf = (text: string, language: string) => `${language}\n${text}`;

function Code({ text, language }: { text: string; language: string }) {
  const { colours } = use(AroundContext);
  const key = keyOf(text, language);
  // The first drawing only finds out what there is to colour.
  if (language && !colours.has(key)) colours.set(key, null);
  const lines = colours.get(key);
  return <pre dir="ltr"><code>{lines ? lines.map((pieces, index) => <span key={index}>{pieces.map(({ text: part, kind }, at) => (kind ? <span key={at} data-code={kind}>{part}</span> : part))}{'\n'}</span>) : text}</code></pre>;
}

function Picture({ path, name }: { path: string; name: string }) {
  const its = use(AroundContext).within.get(path);
  return its?.address.startsWith('data:image/') ? <img src={its.address} alt={name} /> : <em>[{name}]</em>;
}

const components: Components = {
  a({ href = '', children }) {
    const place = leadsTo(href);
    return place ? <a href={place.href} rel="noopener noreferrer">{children}</a> : <>{children}</>;
  },
  img({ src = '', alt = '' }) {
    const strange = leadsTo(String(src));
    // Nothing in this page is loaded from anywhere: who reads it, and when, is nobody's business.
    return strange ? <a href={strange.href} rel="noopener noreferrer">{alt || strange.host}</a> : <Picture path={String(src)} name={alt || String(src)} />;
  },
  code({ children }) {
    const text = String(children ?? '');
    const formula = formulaIn(text);
    if (!formula) return <code dir="ltr">{children}</code>;
    // The first drawing only finds out that there is one.
    if (!canDraw()) use(AroundContext).hasFormulas = true;
    const made = canDraw() ? drawn(formula) : null;
    return made ? <span className="formula" dir="ltr" data-display={formula.isDisplay || undefined} dangerouslySetInnerHTML={{ __html: made }} /> : <span dir="ltr">{formula.written}</span>;
  },
  pre({ node }) {
    const code = node?.children[0] as { properties?: { className?: string[] }; children?: { value?: string }[] } | undefined;
    return <Code text={asWritten(code?.children?.map(({ value }) => value).join('') ?? '').replace(/\n$/, '')} language={code?.properties?.className?.[0]?.replace('language-', '').toLowerCase() ?? ''} />;
  },
};
const plugins = [remarkGfm, meantLines];
const asIs = (address: string) => address;
const Prose = ({ text }: { text: string }) => <div className="prose" dir="auto"><Markdown remarkPlugins={plugins} components={components} urlTransform={asIs}>{withFormulas(text)}</Markdown></div>;

function Did({ item, turn, children }: { item: ItemOf<'act'>; turn: Turn; children?: ReactNode }) {
  const { state, endedAt, output } = item.body;
  const inside = insideOf(item);
  const lasted = endedAt === null ? 0 : workedIn(item.at, endedAt, turn.pauses);
  const line = <>{sentenceOf(item)} <small>{facts(state === 'failed' && t('act.failed'), state === 'refused' && t('act.isRefused'), state === 'lost' && howCut(turn.row), lasted >= 2000 && took(lasted))}</small></>;
  return (
    <>
      {inside.length > 0 || children ? <details open><summary>{line}</summary>{inside.map(({ text, language }, index) => <Code key={index} text={text} language={language} />)}{children}</details> : <p className="did">{line}</p>}
      {output?.pictures?.map(({ path, name }) => <Picture key={path} path={path} name={name} />)}
    </>
  );
}

function Row({ item, turn }: { item: Item; turn: Turn }): ReactNode {
  switch (item.kind) {
    case 'words':
      if (item.body.who === 'agent') return <Prose text={item.body.text} />;
      return (
        <div className="asked">
          <p dir="auto">{item.body.text}</p>
          {item.body.files.map(({ path, name }) => <Picture key={path} path={path} name={name} />)}
        </div>
      );
    case 'thought':
      return <details><summary>{t('chat.thought')}</summary><Prose text={item.body.text} /></details>;
    case 'act': {
      const own = turn.items.filter(({ parent }) => parent === item.itemId);
      return <Did item={item} turn={turn}>{own.length > 0 && <div className="helper">{own.map((one) => <Row key={one.itemId} item={one} turn={turn} />)}</div>}</Did>;
    }
    case 'ask':
      return askedIn(item).map(({ question, reply }, index) => <div key={index} className="question"><Prose text={question} />{reply && <p dir="auto"><strong>{reply}</strong></p>}</div>);
    case 'said':
      return <p className="did" dir="auto">{item.body.text}</p>;
    case 'folded':
      return <p className="did">{t(item.body.reason === 'fresh' ? 'afresh.line' : item.body.reason === 'cleared' ? 'afresh.cleared' : 'chat.folded')}</p>;
    default:
      return null;
  }
}

const names = ['low', 'ground', 'raised', 'line', 'line-strong', 'ink', 'soft', 'faint', 'fire-text', 'plus', 'minus', 'code-key', 'code-val', 'code-num', 'code-fn', 'code-type', 'size-small', 'size-app'];

/** The whole chat as one page: it has everything in it, runs nothing, and loads nothing. Everything is open, and no button is dead. */
export async function asPage({ title, agent, rows, within, thoughts }: { title: string; agent: string; rows: Item[]; within: Within; thoughts: boolean }): Promise<string> {
  const turns = turnReader(thoughts)(rows);
  const around: Around = { within, colours: new Map(), hasFormulas: false };
  const draw = () =>
    renderToStaticMarkup(
      <AroundContext value={around}>
        <main>
          <h1 dir="auto">{title}</h1>
          <p className="did">{agent}, {new Date(rows[0]?.at ?? Date.now()).toLocaleDateString()}</p>
          {turns.map((turn) => (
            <article key={turn.id}>
              {turn.items.filter(({ parent, kind }) => parent === null && (thoughts || kind !== 'thought')).map((item) => <Row key={item.itemId} item={item} turn={turn} />)}
              {turn.row?.body.error && <p className="did" dir="auto">{turn.row.body.error.text}</p>}
            </article>
          ))}
        </main>
      </AroundContext>,
    );
  draw();
  if (around.hasFormulas) await learnToDraw();
  for (const key of around.colours.keys()) {
    const cut = key.indexOf('\n');
    around.colours.set(key, await highlight(key.slice(cut + 1), key.slice(0, cut)));
  }
  const root = getComputedStyle(document.documentElement);
  const colours = names.map((name) => `--${name}:${root.getPropertyValue(`--${name}`).trim()}`).join(';');
  const { lang, dir } = document.documentElement;
  const head = renderToStaticMarkup(
    <head>
      <meta charSet="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <meta name="color-scheme" content="light dark" />
      <meta httpEquiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'" />
      <title>{title}</title>
      <style dangerouslySetInnerHTML={{ __html: `:root{color-scheme:light dark;${colours}}\n${look}` }} />
    </head>,
  );
  return `<!doctype html><html lang="${lang}" dir="${dir || 'ltr'}">${head}<body>${draw()}</body></html>`;
}
