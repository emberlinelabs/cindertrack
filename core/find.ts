import { setImmediate as breathe } from 'node:timers/promises';

import { isEnoughToFind, plainOf, unspaced, type Plain } from '../protocol/plain.ts';
import type { ReadSoFar } from '../protocol/outside.ts';
import type { FoundWords, Piece } from '../protocol/services.ts';
import type { Route } from './http.ts';
import { unmarked } from './plain.ts';
import { Refusal } from './refusal.ts';
import { shownOutside } from './outside-words.ts';
import type { FoundRow } from './store/finding.ts';
import type { Store } from './store/open.ts';
import type { OutsideHit } from './store/outside-words.ts';

/** Names of chats and goals. A page has the newest itself and asks for the older ones, so it is told of more than it shows. */
const mostNames = 100;
/** Chats at a time: three screens. */
const mostHits = 30;
/** So many places of a chat are looked at for the best one; for the others a chat has a search of its own. */
const perChat = 2;
const pieceLength = 180;
const month = 30 * 24 * 60 * 60_000;

const wordsOf = (text: string): string[] => [...new Set(plainOf(text).text.match(/[\p{L}\p{N}]+/gu) ?? [])];

const beginsUnspaced = new RegExp(`^${unspaced}`, 'u');
/** Not within a word. After a letter of Chinese or Japanese the next one begins one. */
const beginning = `(?<!(?!${unspaced})[\\p{L}\\p{N}])`;

/** Where the words asked for begin a word of the text; null when one of them does nowhere. */
function marksIn({ text, at }: Plain, words: string[]): [number, number][] | null {
  const found = words.map((word) => [...text.matchAll(new RegExp(`${beginsUnspaced.test(word) ? '' : beginning}${word}`, 'gu'))].slice(0, 200).map(({ index }): [number, number] => [index, index + word.length]));
  if (found.some((some) => some.length === 0)) return null;
  const all = found.flat().sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  // "app" and "ap" both begin "apple", "時刻" and "刻表" share a letter: one mark over both.
  const apart: [number, number][] = [];
  for (const [from, to] of all) {
    const last = apart.at(-1);
    if (last && from < last[1]) last[1] = Math.max(last[1], to);
    else apart.push([from, to]);
  }
  // A mark that stands by itself after the letter belongs to it: the end is where the next letter begins.
  return apart.map(([from, to]) => [at[from]!, at[to]!]);
}

/** The part of the text where most of the hits stand together, on one line. */
function pieceOf(text: string, marks: [number, number][]): Piece {
  const line = text.replace(/\s/g, ' ');
  if (line.length <= pieceLength) return { text: line, marks };
  const near = (start: number) => marks.filter(([from, to]) => from >= start && to <= start + pieceLength - 60).length;
  const first = marks.reduce((best, mark) => (near(mark[0]) > near(best[0]) ? mark : best))[0];
  let from = Math.max(0, first - 40);
  while (from > 0 && from < first && line[from - 1] !== ' ' && !beginsUnspaced.test(line[from]!)) from++;
  let to = Math.min(line.length, from + pieceLength);
  // Not in the middle of a word, unless it never ends.
  const end = marks.find(([start]) => start === first)![1];
  to = Math.max(to, end);
  while (to < line.length && to > end && line[to] !== ' ' && !beginsUnspaced.test(line[to]!)) to--;
  const before = from > 0 ? '…' : '';
  const move = before.length - from;
  return {
    text: `${before}${line.slice(from, to)}${to < line.length ? '…' : ''}`,
    marks: marks.filter((mark) => mark[0] >= from && mark[1] <= to).map(([a, b]) => [a + move, b + move]),
  };
}

/** What an older CinderTrack put into the search in a way that finds less. A bit at a time: the core does all else meanwhile, and one that was killed goes on here. */
export async function renewSearch({ finding }: Pick<Store, 'finding'>, isOver: () => boolean): Promise<void> {
  while (!isOver() && finding.putAgain(50)) await breathe();
}

export function findRoutes({ store, now, readSoFar = () => null }: { store: Store; now(): number; /** How many chats from outside the search knows the words of. */ readSoFar?(): ReadSoFar | null }): Route[] {
  const { finding, shown, outsideWords } = store;

  async function find(asked: string, projectId: string | null, skip: number): Promise<FoundWords> {
    const words = wordsOf(asked);
    if (!isEnoughToFind(words.join(''))) return { chats: [], goals: [], words: [], more: false, outside: [], moreOutside: false };
    const seen = <Line extends { projectId: string }>(lines: Line[]) => shown.only(lines).filter((line) => projectId === null || line.projectId === projectId);
    const pieceIn = (text: string): Piece | null => {
      const marks = marksIn(plainOf(text), words);
      return marks && pieceOf(text, marks);
    };
    const all = seen(finding.chats());
    const start = plainOf(asked.trim()).text;

    const chats = all.flatMap((chat) => {
      const title = pieceIn(chat.title);
      return title ? [{ chatId: chat.id, projectId: chat.projectId, adapter: chat.adapter, title, archived: chat.archivedAt !== null, changedAt: chat.changedAt }] : [];
    });
    const isFirst = ({ title }: { title: Piece }) => Number(!plainOf(title.text).text.startsWith(start));

    const goals = seen(finding.goals()).flatMap((goal) => {
      const title = pieceIn(goal.title);
      const wish = title ? null : pieceIn(goal.wish);
      if (!title && !wish) return [];
      return [{ goalId: goal.id, projectId: goal.projectId, chatId: goal.chatId, title: title ?? { text: goal.title, marks: [] }, wish, changedAt: goal.changedAt }];
    });

    // Names and words are looked through apart, or everybody else would wait for both.
    await breathe();
    const byId = new Map(all.map((chat) => [chat.id, chat]));
    // Chats of ours whose rows were never read are found by the words that were read for the search alone; so are those that are nobody's here.
    const asIts = ({ adapter, agentSession }: { adapter: string; agentSession: string }) => `${adapter}/${agentSession}`;
    const waiting = new Map(outsideWords.waiting().map((one) => [asIts(one), one.chatId!]));
    const elsewhere = outsideWords.find(words, perChat);
    const ofWaiting = elsewhere.flatMap((hit) => { const chatId = waiting.get(asIts(hit)); return chatId === undefined ? [] : [{ ...hit, id: -hit.id, chatId }]; });
    const settled = [...finding.newest(words, projectId, perChat), ...ofWaiting].filter(({ chatId }) => byId.has(chatId)).sort((a, b) => b.at - a.at);
    // What is being said right now is the most recent of all.
    const running = finding.unsettled().filter((row) => byId.has(row.chatId) && marksIn(plainOf(row.text), words));
    /** The chats in the order of their newest place, with how many they have. */
    const places = new Map<string, number>();
    for (const { chatId, places: its } of [...running.map((row) => ({ ...row, places: 1 })), ...settled]) places.set(chatId, (places.get(chatId) ?? 0) + its);
    const here = new Set([...places.keys()].slice(skip, skip + mostHits));
    const isHere = ({ chatId }: { chatId: string }) => here.has(chatId);
    const toRead = settled.filter(isHere).map(({ id }) => id);
    const said = outsideWords.rows(toRead.filter((id) => id < 0).map((id) => -id)).map((row) => ({ ...row, chatId: waiting.get(asIts(row))! }));
    const hits = [...running.filter(isHere), ...finding.rows(toRead.filter((id) => id > 0)), ...said].map(({ chatId, itemId, who, at, text }: FoundRow) => {
      const chat = byId.get(chatId)!;
      // The two searches do not agree on every letter there is; then the beginning of the text stands there.
      const bare = unmarked(text);
      const piece = pieceIn(bare) ?? pieceIn(text) ?? { text: bare.slice(0, pieceLength), marks: [] };
      // Said just so, or close together, or only somewhere in it; and a month makes half of it.
      const fit = plainOf(text).text.includes(start) ? 3 : piece.marks.length >= words.length ? 2 : 1;
      const score = fit / (1 + Math.max(0, now() - at) / month);
      return { score, hit: { chatId, projectId: chat.projectId, adapter: chat.adapter, title: chat.title, itemId, who, at, archived: chat.archivedAt !== null, piece, places: places.get(chatId)! } };
    });
    hits.sort((a, b) => b.score - a.score || b.hit.at - a.hit.at);
    const best = hits.filter(({ hit }, index) => hits.findIndex((one) => one.hit.chatId === hit.chatId) === index);
    const soFar = readSoFar();
    return {
      chats: chats.sort((a, b) => isFirst(a) - isFirst(b)).slice(0, mostNames), goals: goals.slice(0, mostNames),
      words: best.map(({ hit }) => hit), more: places.size > skip + mostHits,
      ...foundOutside(projectId === null ? elsewhere.filter((hit) => !waiting.has(asIts(hit))) : [], pieceIn, skip),
      ...(soFar && soFar.all > 0 && { reading: soFar }),
    };
  }

  /** One place of each chat that is nobody's here, the last said first. */
  function foundOutside(hits: OutsideHit[], pieceIn: (text: string) => Piece | null, skip: number): Pick<FoundWords, 'outside' | 'moreOutside'> {
    if (hits.length === 0) return { outside: [], moreOutside: false };
    const lines = new Map(shownOutside(store).map((row) => [`${row.adapter}/${row.agentSession}`, row]));
    const byChat = Map.groupBy(hits.filter(({ adapter, agentSession }) => lines.has(`${adapter}/${agentSession}`)), ({ adapter, agentSession }) => `${adapter}/${agentSession}`);
    const here = [...byChat].slice(skip, skip + mostHits);
    const rows = new Map(outsideWords.rows(here.map(([, [hit]]) => hit!.id)).map((row) => [row.id, row]));
    const outside = here.map(([key, its]) => {
      const { adapter, agentSession: id, title, ownTitle, folder } = lines.get(key)!;
      const { who, at, text } = rows.get(its[0]!.id)!;
      const bare = unmarked(text);
      return { adapter, id, title: ownTitle ?? title, folder, who, at, piece: pieceIn(bare) ?? { text: bare.slice(0, pieceLength), marks: [] }, places: its[0]!.places };
    });
    return { outside, moreOutside: byChat.size > skip + mostHits };
  }

  return [{
    method: 'GET',
    path: '/api/find',
    for: 'device',
    async run({ query }) {
      const project = query.get('project');
      if (project !== null && !shown.projects(store.projects.list()).some(({ id }) => id === project)) throw new Refusal(404, 'not-found', 'There is no such project.');
      return { body: await find((query.get('words') ?? '').slice(0, 200), project, Math.max(0, Number(query.get('skip')) || 0)) };
    },
  }];
}
