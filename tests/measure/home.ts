// The home of somebody who has used the app for a year, made up. All of it goes through the store itself, so it has the shape of today.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { crc32, deflateSync } from 'node:zlib';

import { openStore } from '../../core/store/open.ts';
import type { Act, Attachment } from '../../protocol/events.ts';
import type { Item, ItemKind, ItemOf } from '../../protocol/items.ts';

const minute = 60_000;
const day = 24 * 60 * minute;
/** Words a person and an agent could use, in five languages. */
const words = [
  'the harbour board shows every ship of the morning and the test fails when a name is longer than its column so I read the file first and change only that line',
  'bảng giờ tàu của bến cảng hiện đủ các chuyến buổi sáng nhưng kiểm thử lại hỏng khi tên dài hơn cột nên em đọc tệp trước rồi chỉ sửa đúng dòng đó',
  'die Tafel im Hafen zeigt jedes Schiff am Morgen und die Prüfung schlägt fehl wenn ein Name länger ist als seine Spalte darum lese ich zuerst die Datei',
  '港の掲示板は朝の船をすべて表示しますが 名前が列より長いとテストが失敗するので 先にファイルを読み その行だけを直します',
  'табло порта показывает все утренние суда но проверка падает если имя длиннее столбца поэтому сначала читаю файл и меняю только эту строку',
].map((text) => text.split(' '));

const sizes = {
  small: { chats: 12, projects: 3, longest: 300, heavy: 2_000_000, files: 40, pictures: 6 },
  year: { chats: 1200, projects: 25, longest: 10_000, heavy: 500_000_000, files: 5_000, pictures: 200 },
};
export type Size = keyof typeof sizes;
export interface Made {
  chats: number;
  rows: number;
  /** The chats with the most rows and with the most bytes. */
  longest: string;
  heaviest: string;
  /** How many bytes that one has at least. */
  heavy: number;
  /** What stands in the last row of `longest`. */
  lastWords: string;
  /** A project in Git with `files` changed files. */
  changed: { project: string; files: number };
}

/** Numbers that look like chance and are the same for the same seed. */
function chance(seed: number) {
  // Lehmer's rule: each number is the one before times 48271, less all whole times of 2^31 - 1.
  const most = 2 ** 31 - 1;
  let last = (Math.abs(seed) % (most - 1)) + 1;
  const next = () => (last = (last * 48_271) % most) / most;
  return { next, below: (end: number) => Math.floor(next() * end), one: <T>(of: readonly T[]): T => of[Math.floor(next() * of.length)]! };
}

function picture(shade: number): Buffer {
  const [width, height] = [240, 160];
  const lines = Buffer.alloc((width + 1) * height);
  for (let at = 0; at < lines.length; at++) lines[at] = at % (width + 1) === 0 ? 0 : (at * shade) % 251;
  const chunk = (name: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(name), data]);
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)];
    length.writeUInt32BE(data.length);
    sum.writeUInt32BE(crc32(body));
    return Buffer.concat([length, body, sum]);
  };
  const head = Buffer.alloc(13);
  head.writeUInt32BE(width);
  head.writeUInt32BE(height, 4);
  head.set([8, 0, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(lines)), chunk('IEND', Buffer.alloc(0))]);
}

export function makeHome(folder: string, size: Size, seed: number): Made {
  const { chats: count, projects: projectCount, longest: mostRows, heavy, files, pictures } = sizes[size];
  const { next, below, one } = chance(seed);
  const id = () => Array.from({ length: 12 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[below(36)]).join('');
  const now = Date.now();
  const say = (length: number, language = below(5)) => {
    const from = words[language]!;
    const start = below(from.length);
    return Array.from({ length }, (_, at) => from[(start + at * (1 + (at % 3))) % from.length]).join(' ');
  };
  const file = () => `src/${one(['board', 'tide', 'ledger', 'kites', 'words'])}/${one(['read', 'draw', 'sum', 'open'])}${below(40)}.ts`;

  mkdirSync(path.join(folder, 'data'), { recursive: true, mode: 0o700 });
  const store = openStore(path.join(folder, 'data/cindertrack.db'));
  try {
    const projects = Array.from({ length: projectCount }, (_, at) => {
      const place = path.join(folder, 'work', `project-${at}`);
      mkdirSync(place, { recursive: true });
      const project = { id: id(), name: `${one(['Harbour', 'Seed', 'Paper', 'Night', 'River'])} ${one(['board', 'ledger', 'kites', 'post', 'maps'])} ${at + 1}`, path: place, missing: false };
      store.projects.add(project);
      return project;
    });
    changeFiles(projects[0]!.path, files);

    /** How many rows each has: half are short talks, one in twenty goes on for days. */
    const rowsOf = (at: number) => {
      if (at === 0) return mostRows;
      const place = next();
      if (place < 0.5) return 5 + below(35);
      if (place < 0.95 || size === 'small') return Math.round(40 * Math.exp(next() * Math.log(size === 'small' ? 4 : 50)));
      return 2000 + below(3000);
    };

    let rows = 0;
    let drawn = 0;
    let lastWords = '';
    const ids: string[] = [];
    for (let at = 0; at < count; at++) {
      const chatId = id();
      const isHelper = at > 2 && at % 10 === 3;
      const parentChatId = isHelper ? ids[at - 1 - below(2)]! : null;
      // The two that are opened stand first; the others lie as over a year, more of them lately.
      const changedAt = at < 2 ? now - (at + 1) * minute : now - 10 * minute - next() ** 2 * 365 * day;
      const { path: place, id: projectId } = projects[at < 2 ? 0 : below(projectCount)]!;
      const title = `${say(3 + below(4))} ${at}`;
      const items = at === 1 ? heavyRows() : talk(rowsOf(at), changedAt);
      const last = items.findLast((row): row is ItemOf<'words'> => row.kind === 'words');
      if (at === 0 && last) lastWords = last.body.text = `The last words of the longest chat ${chatId}`;
      store.inOne(() => {
        store.chats.add({
          id: chatId, projectId, title, adapter: one(['claude', 'codex', 'pi']), folder: place, parentChatId, changedAt,
          options: { model: null, effort: null, permission: 'ask', fast: false },
          createdAt: items[0]!.at, pinned: at < 2, unread: next() < 0.02, archivedAt: at > 40 && next() < 0.3 ? changedAt : null,
          context: { used: 10_000 + below(180_000), size: 200_000 },
        });
        store.putRows(chatId, items);
        if (parentChatId) {
          store.helpers.add({
            id: chatId, parentChatId, goalId: null, name: `helper-${at}`, role: null, ownFolder: false, task: say(20), asked: `asked-${at}`, askedIn: null, run: 1, state: 'waiting', askedAt: items[0]!.at,
          });
          store.helpers.change(chatId, { state: 'ended', how: 'done', beganAt: items[0]!.at, beganSeq: 1, endedAt: changedAt });
        } else if (next() < 0.44) {
          const goalId = id();
          // Few of a year wait for the person; the rest is over.
          const state = at > 1 && at < 9 ? 'ready' : next() < 0.9 ? 'done' : 'dropped';
          store.goals.add({
            id: goalId, projectId, leadChatId: chatId, title, wish: say(25), state, round: 1, question: null, capShare: null, usedShare: next() / 50, land: { how: 'merge', into: null, after: null },
            folder: place, branch: null, base: null, cutFrom: null, createdAt: items[0]!.at, changedAt, endedAt: state === 'ready' ? null : changedAt,
          });
          store.goalChats.add({ goalId, chatId, round: 1, role: 'maker' });
        }
      });
      ids.push(chatId);
      rows += items.length;

      function talk(length: number, end: number): Item[] {
        const made: Item[] = [];
        let time = end - length * 20_000;
        const put = <K extends ItemKind>(kind: K, body: ItemOf<K>['body'], turnId: string | null, itemId = id()) => {
          made.push({ itemId, firstSeq: 0, lastSeq: 0, at: (time += 20_000), turnId, parent: null, kind, body } as Item);
          return itemId;
        };
        while (made.length < length) {
          const turnId = id();
          const steps = Math.min(length - made.length - 2, 2 + below(30));
          put('turn', { woken: false, endedAt: Math.min(end, time + (steps + 2) * 20_000), how: 'done', model: one(['large', 'middle']), used: { input: below(3000), cacheRead: below(150_000), cacheWritten: below(20_000), output: 200 + below(6000) } }, turnId, turnId);
          const attached: Attachment[] = [];
          if (drawn < pictures && (drawn < 6 || next() < 0.02)) attached.push(attach(chatId, picture(3 + (drawn++ % 200))));
          put('words', { who: 'person', text: say(5 + below(60)), files: attached }, turnId);
          for (let step = 0; step < steps; step++) {
            if (step === steps - 1 || next() < 0.15) put('words', { who: 'agent', text: Array.from({ length: 1 + below(5) }, () => say(20 + below(80))).join('\n\n'), files: [] }, turnId);
            else if (next() < 0.1) put('thought', { text: say(30) }, turnId);
            else put('act', { ...act(), state: next() < 0.05 ? 'failed' : 'ok', endedAt: time + 5000 }, turnId);
          }
        }
        return made;
      }
      /** Commands with long outputs, as a chat has that built and tested all day. */
      function heavyRows(): Item[] {
        const line = `${say(12, 0)}\n`;
        const text = line.repeat(Math.ceil(62_000 / line.length));
        const [turn, asked] = talk(3, now - 2 * minute);
        const acts = Array.from({ length: Math.ceil(heavy / text.length) }, (_, step): Item => ({ itemId: `heavy-${step}`, firstSeq: 0, lastSeq: 0, at: turn!.at + step, turnId: turn!.itemId, parent: null, kind: 'act', body: { act: { kind: 'run', command: `npm test -- --part ${step}` }, state: 'ok', endedAt: turn!.at + step, output: { text: `${step}\n${text}`, exitCode: 0 } } }));
        return [turn!, asked!, ...acts];
      }
    }
    return { chats: count, rows, longest: ids[0]!, heaviest: ids[1]!, heavy, lastWords, changed: { project: projects[0]!.id, files } };
  } finally {
    store.close();
  }

  function act(): { act: Act; output?: { text: string; exitCode?: number } } {
    const kind = next();
    if (kind < 0.35) return { act: { kind: 'read', path: file() } };
    if (kind < 0.7) return { act: { kind: 'run', command: `npm test ${file()}` }, output: { text: `${say(8, 0)}\n`.repeat(1 + below(30)), exitCode: 0 } };
    if (kind < 0.85) return { act: { kind: 'search', query: say(2) } };
    const lines = 1 + below(20);
    return { act: { kind: 'change', files: [{ path: file(), how: 'edit', added: lines, removed: 1, diff: `@@ -1,1 +1,${lines} @@\n-${say(6, 0)}\n${`+${say(6, 0)}\n`.repeat(lines)}` }] } };
  }

  function attach(chatId: string, data: Buffer): Attachment {
    const place = path.join(folder, 'data/files', chatId);
    mkdirSync(place, { recursive: true, mode: 0o700 });
    const name = `${id()}.png`;
    writeFileSync(path.join(place, name), data, { mode: 0o600 });
    return { name: 'board.png', mime: 'image/png', path: path.join(place, name), bytes: data.length };
  }
}

/** A repository in which that many files have changed since its only commit. */
function changeFiles(place: string, count: number): void {
  const write = (text: string) => {
    for (let at = 0; at < count; at++) {
      if (at % 100 === 0) mkdirSync(path.join(place, `part-${at / 100}`), { recursive: true });
      writeFileSync(path.join(place, `part-${Math.floor(at / 100)}`, `file-${at}.txt`), `${at}\n${text}`);
    }
  };
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Robin Quay', '-c', 'user.email=robin@quay.example', '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd: place, stdio: 'ignore' });
  write('one\ntwo\nthree\n');
  git('init', '-q', '-b', 'main');
  git('add', '-A');
  git('commit', '-qm', 'The beginning');
  write('one\n2\nthree\nfour\n');
}
