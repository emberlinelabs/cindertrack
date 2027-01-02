import { createContext, memo, use, useMemo, useState, type ComponentProps, type ReactNode, type Ref } from 'react';
import Markdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { FileSign } from '../parts/file-sign.tsx';
import '../parts/goes-on.css';
import { t } from '../words/words.ts';
import { createBlocks } from './blocks.ts';
import { useChatPlace } from './chat-place.tsx';
import { CodeBlock } from './code.tsx';
import { Diagram } from './diagram.tsx';
import { Formula } from './formula.tsx';
import { isServedHere } from '../frame/open-file.ts';
import { go } from '../frame/place.ts';
import { fileAddress, fileIn, leadsTo, nameOf, pathsInProse, type FilePlace } from './links.ts';
import { asWritten, formulaIn, withFormulas } from './maths.ts';
import { meantLines } from './meant-lines.ts';
import { pageOf, ShownPage } from './shown-page.tsx';
import { tidy } from './tidy.ts';
import './markdown.css';

interface Node {
  type: string;
  tagName?: string;
  value?: string;
  properties?: Record<string, unknown>;
  children?: Node[];
}

const directed = new Set(['table', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'td', 'th']);

/** Each block reads in the direction of its own words; a path in prose becomes a link; a column says where it ends without a style of its own. */
function ours() {
  const walk = (node: Node) => {
    if (node.tagName && directed.has(node.tagName)) node.properties = { ...node.properties, dir: 'auto' };
    if (node.tagName === 'a' || node.tagName === 'code' || node.tagName === 'pre') return;
    node.children = node.children?.flatMap((child): Node[] => {
      walk(child);
      return child.type === 'text' ? pathsOf(child.value ?? '') : [child];
    });
  };
  return walk;
}

function pathsOf(text: string): Node[] {
  const nodes: Node[] = [];
  let from = 0;
  for (const found of text.matchAll(pathsInProse)) {
    nodes.push({ type: 'text', value: text.slice(from, found.index) }, { type: 'element', tagName: 'a', properties: { href: found[0] }, children: [{ type: 'text', value: found[0] }] });
    from = found.index + found[0].length;
  }
  return [...nodes, { type: 'text', value: text.slice(from) }];
}

const textOf = (node: Node | undefined): string => node?.value ?? node?.children?.map(textOf).join('') ?? '';

/** What is in a link leads where the link does, and nowhere by itself. */
const InLinkContext = createContext(false);

/** The name keeps its sign beside it: the unseen letter behind it lets no line end there, and is not copied. */
function FileLink({ file, children }: { file: FilePlace; children?: ReactNode }) {
  const { fileAt } = useChatPlace();
  return <a className="path" href={fileAt(file.path, file.line)} title={file.path}><span aria-hidden><FileSign path={file.path} />{'\u2060'}</span><InLinkContext value>{children}</InLinkContext></a>;
}

export function Link({ href = '', children }: { href?: string; children?: ReactNode }) {
  const { named, chatId, projectId } = useChatPlace();
  const place = leadsTo(href);
  if (place) {
    const isPlain = typeof children === 'string' && (children === place.host || (!children.includes('@') && [children, `https://${children}`].some((said) => leadsTo(said)?.host === place.host)));
    return (
      <a
        href={place.href} target="_blank" rel="noopener noreferrer" title={place.href}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || !chatId || !isServedHere(place.href, projectId)) return;
          event.preventDefault();
          go({ view: 'browser', chatId, path: place.href });
        }}
      >
        <InLinkContext value>{children}</InLinkContext>
        {/* A stranger's words may say another place than the one they lead to. */}
        {!isPlain && <span className="host">&nbsp;({place.host})</span>}
      </a>
    );
  }
  const file = fileIn(safeDecoded(href), named);
  if (!file) return children;
  return <FileLink file={file}>{children}</FileLink>;
}

function safeDecoded(address: string): string {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
}

function Code({ children }: { children?: ReactNode }) {
  const { named } = useChatPlace();
  const isInLink = use(InLinkContext);
  const grows = use(GrowsContext);
  const text = String(children ?? '');
  const formula = formulaIn(text);
  if (formula) return <Formula formula={formula} isOpen={grows && !/(?:\$|\\[\])])$/.test(formula.written.slice(1))} />;
  const file = isInLink ? null : fileIn(text, named);
  if (!file) return <code dir="ltr">{children}</code>;
  return <FileLink file={file}><code dir="ltr">{children}</code></FileLink>;
}

/** One of the machine's own files is shown; one of the web is loaded only when it is asked for, since loading it tells its owner who reads. */
function Picture({ src = '', alt = '' }: { src?: string; alt?: string }) {
  const place = useChatPlace();
  const strange = leadsTo(src);
  const [isWanted, setWanted] = useState(false);
  const [isBroken, setBroken] = useState(false);
  if (strange && !isWanted) {
    return (
      <button type="button" className="strange" title={strange.href} onClick={() => setWanted(true)}>
        {alt ? `${alt} (${strange.host})` : t('chat.strangePicture', { host: strange.host })}, <u>{t('chat.loadPicture')}</u>
      </button>
    );
  }
  // Written out whole. As a picture it runs nothing and loads nothing.
  const inside = /^data:(image\/[^,;]+)[^,]*,/i.exec(src);
  const path = safeDecoded(src).replace(/^file:\/\//, '');
  const name = alt || (inside ? inside[1]! : nameOf(path));
  if (isBroken || (!strange && !inside && /^[a-z][\w+.-]*:/i.test(path))) return <span className="host">{t('chat.pictureFailed')}: {inside ? name : alt || path}</span>;
  const shown = strange?.href ?? (inside ? src : fileAddress(place, path));
  return (
    <button type="button" className="shown" aria-label={name} title={strange || inside ? undefined : path} onClick={() => place.openPicture([{ src: shown, name }], 0)}>
      <img src={shown} alt={name} loading="lazy" decoding="async" referrerPolicy="no-referrer" onError={() => setBroken(true)} />
    </button>
  );
}

const heading = (level: 3 | 4) =>
  function Heading({ children, dir }: ComponentProps<'h3'>) {
    const Tag = `h${level}` as const;
    return <Tag dir={dir}>{children}</Tag>;
  };
/** So many letters wide a cell is at least, or a long one stands beside many others with a word to a line: four times the text, twice the width and twice the lines. */
const roomFor = (letters: number) => Math.min(32, Math.round(1.4 * Math.sqrt(letters)));
const cell = (Tag: 'th' | 'td') =>
  function Cell({ children, node, style, dir }: ComponentProps<'td'> & { node?: Node }) {
    return <Tag dir={dir} style={{ '--room': `${roomFor(textOf(node).length)}ch` } as object} data-ends={style?.textAlign === 'right' || undefined} data-middle={style?.textAlign === 'center' || undefined}>{children}</Tag>;
  };

/** The block it stands in is still being written. */
const GrowsContext = createContext(false);

/** The file a block is of, where its first line names one: "title=a.ts", or only "src/a.ts". A version such as "v1.2" is none. */
const fileOf = (told: string | null | undefined): string | undefined => /(?:^|\s)(?:(?:title|file|filename)=)?["']?([\w./@-]*\w\.[a-z]\w*)["']?(?=\s|$)/i.exec(told ?? '')?.[1];

function Fence({ text, language, name }: { text: string; language: string; name?: string | undefined }) {
  const grows = use(GrowsContext);
  if (language === 'mermaid' && !grows) return <Diagram text={text} />;
  const page = grows ? null : pageOf(text, language);
  return (
    <>
      <CodeBlock text={text} language={language} name={name} />
      {page && <ShownPage html={page} />}
    </>
  );
}

const components: Components = {
  a: Link,
  code: Code,
  img: Picture as Components['img'],
  pre({ node }) {
    const code = node?.children[0] as Node | undefined;
    const names = code?.properties?.className as string[] | undefined;
    return <Fence text={asWritten(textOf(code)).replace(/\n$/, '')} language={names?.[0]?.replace('language-', '').toLowerCase() ?? ''} name={fileOf((code as { data?: { meta?: string | null } } | undefined)?.data?.meta)} />;
  },
  table: ({ children, dir }) => <div className="sideways goes-on" dir={dir} tabIndex={0} role="region" aria-label={t('chat.table')}><table>{children}</table></div>,
  th: cell('th'),
  td: cell('td'),
  // Over them stands the name of the page and what was asked.
  h1: heading(3), h2: heading(3), h3: heading(4), h4: heading(4), h5: heading(4), h6: heading(4),
};
const ofTalk = [remarkGfm, meantLines];
const ofFile = [remarkGfm];
const rehype = [ours];
/** Every address is judged where it is drawn. */
const asIs = (address: string) => address;

const Block = memo(function Block({ text, grows, fromFile }: { text: string; grows: boolean; fromFile: boolean }) {
  return <Markdown remarkPlugins={fromFile ? ofFile : ofTalk} rehypePlugins={rehype} components={components} urlTransform={asIs}>{withFormulas(text, grows)}</Markdown>;
});

/** Words in Markdown. Text that grows draws only its last block again. `fromFile`: its lines were only wrapped, those of a talk are meant. */
export function Prose({ text, grows = false, fromFile = false, ref }: { text: string; grows?: boolean; fromFile?: boolean; ref?: Ref<HTMLDivElement> }) {
  const blocks = useMemo(createBlocks, []);
  blocks.set(text);
  const all = blocks.read();
  return (
    <div ref={ref} className="prose wrote">
      {all.map((block, index) => {
        const isLast = grows && index === all.length - 1;
        return <GrowsContext key={index} value={isLast}><Block text={isLast ? tidy(block) : block} grows={isLast} fromFile={fromFile} /></GrowsContext>;
      })}
    </div>
  );
}
