import { Brain, ChevronDown, ChevronUp, Copy, Ellipsis, File, Pencil, Reply, Undo2 } from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { Outgoing } from '../../protocol/commands.ts';
import type { Attachment } from '../../protocol/events.ts';
import type { ItemOf } from '../../protocol/items.ts';
import { presetOfFile, slugIn, type Named } from '../../protocol/preset-names.ts';
import { replyIn, wordsOf } from '../../protocol/reply.ts';
import { toldAs } from '../crew/told-as.ts';
import { keep, keptNow, useKept } from '../frame/kept.ts';
import { keyOf, keyWords } from '../frame/keys.ts';
import { tell } from '../list/way-back.ts';
import { useChat } from '../live/use-store.ts';
import { Button } from '../parts/button.tsx';
import { Menu } from '../parts/menu.tsx';
import { facts, moment, number, t } from '../words/words.ts';
import { useBackHere } from './back-here.tsx';
import { useChatPlace, type Shown } from './chat-place.tsx';
import { useChanging } from './changing.tsx';
import { WithCommand, WithMentions } from './command-tag.tsx';
import { copy } from './copy.tsx';
import { addressOfKept, fileAddress, nameOf, onePlace } from './links.ts';
import { Prose } from './markdown.tsx';
import { takeBack } from './queue.tsx';
import { Answers, reply } from './reply.tsx';
import { isPicture } from './uploads.ts';
import { useWidth } from '../frame/width.ts';
import { useFoundHere } from './use-find.ts';
import './words.css';

type Words = ItemOf<'words'>;

/** What was asked, by its place among all that was asked. */
export interface Asked {
  id: string;
  turnId: string;
  text: string;
  at: number;
}

/** Lines that begin with "> ", as "Quote" puts them into the box. */
const quotes = /((?:^>(?: .*)?(?:\n|$))+)/m;
/** Words of a person with what they quote set apart. A `blockquote` may not stand in a paragraph. */
function WithQuotes({ text, presets }: { text: string; presets: Named[] }) {
  return text.split(quotes).map((piece, at, all) => {
    if (at % 2) return <span key={at} role="blockquote">{piece.trimEnd().replace(/^> ?/gm, '')}</span>;
    // The empty lines around a quote are its margin.
    const words = piece.replace(at > 0 ? /^\n/ : '', '').replace(at < all.length - 1 ? /\n{1,2}$/ : '', '');
    return words && <span key={at}>{at === 0 ? <WithCommand text={words} presets={presets} /> : <WithMentions text={words} presets={presets} />}</span>;
  });
}

/** Plain text of a person, as they wrote it, cut to a few lines until they want all of it. Over it stands what it answers. */
function Written({ text, files, onCut }: { text: string; files: Attachment[]; onCut?(isCut: boolean): void }) {
  const words = useRef<HTMLParagraphElement>(null);
  const its = replyIn(text);
  // Those its agent was told of, by the files that went along: a preset may be gone since.
  const presets = files.flatMap(({ name }) => { const its = presetOfFile(name); return its ? [{ name: its, slug: slugIn(its) ?? its }] : []; });
  const [isPressed, setWhole] = useState(false);
  const isWhole = useFoundHere() || isPressed;
  const [isLong, setLong] = useState(false);
  useLayoutEffect(() => {
    const it = words.current!;
    if (!isWhole) setLong(it.scrollHeight > it.clientHeight + 1);
  }, [text, isWhole]);
  return (
    <>
      {its && <Answers to={its.reply} />}
      <p ref={words} className="wrote" dir="auto" data-cut={!isWhole || undefined}><WithQuotes text={its?.words ?? text} presets={presets} /></p>
      {isLong && (
        <button type="button" className="all" aria-expanded={isWhole} onClick={() => (setWhole(!isWhole), onCut?.(isWhole))}>
          {t(isWhole ? 'chat.less' : 'chat.more')}
        </button>
      )}
    </>
  );
}

/** Of a message that heads its turn: so many turns begin with it or later, and whether something stands above it. */
interface Heads { later: number; hasBefore: boolean }

/** What can be done with a message of the person. In the middle of a turn nothing can go back to it. */
function MessageMenu({ item, heads }: { item: Words; heads?: Heads }) {
  const { chatId, isPart } = useChatPlace();
  const chat = useChat(chatId);
  const { begin } = useChanging(chatId);
  const { branchItem, folderItems, backItems, asks } = useBackHere(chatId, item.itemId, heads?.later ?? 0);
  const isBusy = chat?.state === 'working' || chat?.state === 'asking';
  const text = wordsOf(item.body.text);
  const items = [
    ...(chat && !isPart && text ? [{ label: t('chat.reply'), icon: Reply, onPress: () => reply(chatId, item.itemId, 'person', text) }] : []),
    ...(text ? [{ label: t('chat.copyMessage'), icon: Copy, onPress: () => void copy(text).then((well) => tell(() => t(well ? 'chat.copied' : 'chat.notCopied'))) }] : []),
    ...(chat && !isPart && !chat.archivedAt && !isBusy ? [{ label: t('chat.change.begin'), icon: Pencil, onPress: () => begin(item) }] : []),
    ...(chat && !isPart && heads && !isBusy ? [...(heads.hasBefore ? [branchItem, ...folderItems] : []), ...backItems] : []),
  ];
  return items.length > 0 && <><span className="more"><Menu button={<Button icon={Ellipsis} hint={t('chat.moreMessage')} />} items={items} /></span>{asks}</>;
}

/** What the person asked. It heads its turn and stays at the top while the answer is read; opened whole, it goes with the page. */
export const Head = memo(function Head({ item, asked, isComplete, isPinned, later, goTo }: { item: Words; asked: Asked[]; isComplete: boolean; isPinned: boolean; /** So many turns stand below. */ later: number; goTo(id: string): void }) {
  const [isFolded, setCut] = useState(true);
  const isCut = !useFoundHere() && isFolded;
  const at = asked.findIndex(({ id }) => id === item.itemId);
  const [before, after] = [asked[at - 1], asked[at + 1]];
  // How many there are is known only when all of them are here.
  const place = isComplete ? t('chat.askedAt', { at: at + 1, count: asked.length }) : moment(item.at);
  // On a phone only one line of it stays at the top, over what is read, until that is pressed.
  const isPhone = useWidth() === 'phone';
  const [isShown, setShown] = useState(false);
  if (isShown && !isPinned) setShown(false);
  const head = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!isPhone) return;
    const its = new ResizeObserver(() => head.current!.parentElement!.style.setProperty('--tall-head', `${head.current!.offsetHeight}px`));
    its.observe(head.current!);
    return () => its.disconnect();
  }, [isPhone]);
  // Whoever reads on wants the room back. The page also scrolls by itself, while an agent writes: only a hand counts.
  useEffect(() => {
    if (!isShown) return;
    const page = head.current!.closest('.page')!;
    const ends = new AbortController();
    for (const name of ['touchmove', 'wheel']) page.addEventListener(name, () => setShown(false), { passive: true, signal: ends.signal });
    return () => ends.abort();
  }, [isShown]);
  const brief = asked[at]?.text ?? '';
  return (
    <div ref={head} className="head-words" data-wordless={!item.body.text || undefined} data-stays={isCut || undefined} data-brief={(isPhone && isPinned && !isShown) || undefined}>
      <h2 className="wrote"><Written files={item.body.files} text={item.body.text || facts(...item.body.files.map(({ name }) => name))} onCut={setCut} /></h2>
      <div className="step" data-pinned={isPinned || undefined}>
        {asked.length > 1 && (
          <div className="ways">
            <Menu
              button={<Button kind="bare" label={place} hint={t('chat.asked')} opens />}
              find={asked.length > 10}
              items={asked.map(({ id, text, at: when }) => ({ label: text.length > 52 ? `${text.slice(0, 50).trimEnd()}…` : text, fact: moment(when), on: id === item.itemId, onPress: () => goTo(id) }))}
            />
            <Button icon={ChevronUp} hint={`${t('chat.askedBefore')} ${keyWords(keyOf('chat.askedBefore'))}`} off={!before} onPress={() => before && goTo(before.id)} />
            <Button icon={ChevronDown} hint={`${t('chat.askedAfter')} ${keyWords(keyOf('chat.askedAfter'))}`} off={!after} onPress={() => after && goTo(after.id)} />
          </div>
        )}
        <time>{moment(item.at)}</time>
        <MessageMenu item={item} heads={{ later: later + 1, hasBefore: !isComplete || at > 0 }} />
        {isPhone && isPinned && !isShown && <button type="button" className="brief" aria-expanded={false} onClick={() => setShown(true)}><bdi>{brief}</bdi></button>}
      </div>
    </div>
  );
});

/** What was just sent, until the agent takes it up. `starts`: the core has it, and the process of the agent has to start for it. */
export function OnItsWay({ message, starts }: { message: Outgoing; starts: boolean }) {
  const { agent, chatId } = useChatPlace();
  const { text, files } = message;
  const hasFiles = files.length > 0;
  const step = <div className="step"><span className="on-its-way" role="status">{starts ? t('chat.onItsWay', { agent }) : t('chat.sending')}</span><span className="more on-its-way"><Button icon={Undo2} hint={t('box.takeBack')} onPress={() => takeBack(chatId, message)} /></span></div>;
  // The same rows as once it is taken up, so that nothing moves then.
  return (
    <>
      <div data-kind="head" data-before={hasFiles ? 'attached' : undefined}>
        <div className="head-words" data-wordless={!text || undefined}>
          <h2 className="wrote"><Written files={files} text={toldAs(message)?.line ?? (text || facts(...files.map(({ name }) => name)))} /></h2>
          {step}
        </div>
      </div>
      {hasFiles && <div data-kind="attached" data-after="head"><div className="went-with"><Attached files={files} />{step}</div></div>}
    </>
  );
}

/** What went with the words that head a turn. A row of its own, for in one layout those stay at the top without it; where they do not, the time stands under both. */
export const WentWith = memo(function WentWith({ item, asked, isComplete, later }: Pick<Parameters<typeof Head>[0], 'item' | 'asked' | 'isComplete' | 'later'>) {
  return (
    <div className="went-with">
      <Attached files={item.body.files} />
      <div className="step">
        <time>{moment(item.at)}</time>
        <MessageMenu item={item} heads={{ later: later + 1, hasBefore: !isComplete || asked[0]?.id !== item.itemId }} />
      </div>
    </div>
  );
});

/** Words of the person further down in a turn, or words the app wrote for them. */
export function Said({ item }: { item: Words }) {
  const helper = useChat(useChatPlace().chatId)?.helper;
  return (
    <div className="said-words">
      <div className="wrote">
        {item.body.from === 'app' && <span className="from">{t(helper && !helper.role ? 'crew.fromParent' : 'chat.writtenByApp')}</span>}
        {item.body.text && <Written files={item.body.files} text={item.body.text} />}
        <Attached files={item.body.files} />
      </div>
      <div className="step">
        <time>{moment(item.at)}</time>
        {item.body.from !== 'app' && <MessageMenu item={item} />}
      </div>
    </div>
  );
}

/** What went with a message: pictures as pictures, the rest by name. */
export function Attached({ files }: { files: Attachment[] }) {
  const place = useChatPlace();
  const [broken, setBroken] = useState<ReadonlySet<string>>(new Set());
  if (files.length === 0) return null;
  const isShown = (file: Attachment) => isPicture(file) && !broken.has(file.path);
  const pictures = files.filter(isShown);
  const shown = pictures.map(({ path, name }): Shown => ({ src: fileAddress(place, path), name }));
  return (
    <div className="with-words">
      {pictures.map(({ path, name }, index) => (
        <button key={path} type="button" aria-label={name} onClick={() => place.openPicture(shown, index)}>
          <img src={shown[index]!.src} alt="" loading="lazy" decoding="async" onError={() => setBroken((known) => new Set([...known, path]))} />
        </button>
      ))}
      {files.filter((file) => !isShown(file)).map(({ path, name }) => (
        <a key={path} className="file" title={path} {...(addressOfKept(path, place.chatId) ? { href: addressOfKept(path, place.chatId)!, download: name } : { href: place.fileAt(path) })}><File aria-hidden /><bdi>{name}</bdi></a>
      ))}
    </div>
  );
}

const ofPicture = /\.(?:png|jpe?g|gif|webp|avif|svg|bmp|ico)$/i;
/** So many tiles stand under an answer; the pictures without one are behind the last of them. */
const mostTiles = 6;
const none: readonly string[] = [];
/**
 * The pictures an answer names, so that nobody has to open a file to see one. What cannot be shown is still the link in the words, and is not
 * tried again when these are drawn anew: its empty place would move the page each time.
 */
function NamedPictures({ itemId, text, words }: { itemId: string; text: string; words: RefObject<HTMLDivElement | null> }) {
  const place = useChatPlace();
  const { chatId, named, folder } = place;
  const [found, setFound] = useState(none);
  const lost = `pictures not there ${chatId}/${itemId}`;
  const [broken] = useKept(lost, none);
  // Read from the words as they are drawn: what is a link there, and what is code or a picture already, is decided once.
  useLayoutEffect(() => {
    const titles = (which: string) => [...words.current!.querySelectorAll<HTMLElement>(which)].map(({ title }) => title);
    const seen = new Set(titles('.shown[title]').map((path) => onePlace(path, folder)));
    const paths = titles('a.path').filter((path) => ofPicture.test(path) && !seen.has(onePlace(path, folder)) && seen.add(onePlace(path, folder)));
    setFound((before) => (before.join('\n') === paths.join('\n') ? before : paths));
  }, [text, named, folder, words]);
  const paths = found.filter((path) => !broken.includes(path));
  // A chat begun in the program of its agent has no address for its files.
  if (!chatId || paths.length === 0) return null;
  // shortcut: a tile loads the whole file, when it comes near the view; pictures made small by the core, once that is felt on a slow line
  const pictures = paths.map((path): Shown => ({ src: fileAddress(place, path), name: nameOf(path) }));
  const seen = paths.length > mostTiles ? paths.slice(0, mostTiles - 1) : paths;
  return (
    <div className="with-words">
      {seen.map((path, index) => (
        <button key={path} type="button" aria-label={nameOf(path)} title={path} onClick={() => place.openPicture(pictures, index)}>
          <img src={pictures[index]!.src} alt="" loading="lazy" decoding="async" onError={() => keep(lost, [...keptNow(lost, none), path])} />
        </button>
      ))}
      {seen.length < paths.length && <button type="button" onClick={() => place.openPicture(pictures, seen.length)}><bdi dir="ltr">+{number(paths.length - seen.length)}</bdi></button>}
    </div>
  );
}

export const Answer = memo(function Answer({ item, grows }: { item: Words; grows: boolean }) {
  const words = useRef<HTMLDivElement>(null);
  return <><Prose ref={words} text={item.body.text} grows={grows} />{!grows && <NamedPictures itemId={item.itemId} text={item.body.text} words={words} />}</>;
});

/** What an agent thought, whole. Its stop on the line of the turn, or its sign where there is none, tells it from what the agent says, and the name does for who listens. */
export const Thought = memo(function Thought({ item, grows }: { item: ItemOf<'thought'>; grows: boolean }) {
  return <div className="thought" role="group" aria-label={t(grows ? 'chat.thinking' : 'chat.thought')}><Brain aria-hidden /><Prose text={item.body.text} grows={grows} /></div>;
});
