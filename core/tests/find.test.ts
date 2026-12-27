import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';

import type { AgentEvent } from '../../protocol/events.ts';
import { FoundSchema, type FoundWords, type Piece } from '../../protocol/services.ts';
import { askedBeside } from '../store/chats.ts';
import { openHouse, says, type House } from './house.ts';

let house: House;
let token: string;
before(async () => {
  house = await openHouse();
  ({ token } = await house.pair());
  house.store.projects.add({ id: 'q', name: 'Q', path: '/q', missing: false });
});
after(() => house.close());

const find = async (words: string, project?: string): Promise<FoundWords> =>
  FoundSchema.parse((await house.ask(`/api/find?words=${encodeURIComponent(words)}${project ? `&project=${project}` : ''}`, { token })).body);
const marked = ({ text, marks }: Piece) => marks.map(([from, to]) => text.slice(from, to));
const ids = (found: FoundWords) => found.words.map(({ itemId }) => itemId);
let turns = 0;
/** One turn of a chat that is over. */
function talk(chatId: string, ...events: AgentEvent[]): void {
  const turnId = `t${++turns}`;
  house.tell(chatId, { type: 'turn-began', turnId }, ...events, { type: 'turn-over', turnId, how: 'done' });
}
const asks = (itemId: string, full: string): AgentEvent => ({ type: 'words', itemId, who: 'person', full });

test('Vietnamese is found with its marks and without, both ways, in both Unicode forms', async () => {
  house.addChat('vi', { title: 'Đường dẫn chậm' });
  talk('vi', asks('v1', 'Sửa đường dẫn tới trang thanh toán'.normalize('NFC')), says('v2', 'Đã sửa đường dẫn rồi'.normalize('NFD')), asks('v3', 'sua duong dan'));
  for (const words of ['đường dẫn', 'duong dan', 'ĐƯỜNG', 'đường'.normalize('NFD'), 'dẫn đường']) {
    const found = await find(words);
    assert.deepEqual([found.chats.length, found.words[0]!.places], [1, 3], words);
  }
  const [first, second] = [await find('đường dẫn'), await find('thanh toan')];
  assert.deepEqual(marked(first.chats[0]!.title), ['Đường', 'dẫn']);
  assert.deepEqual(marked(second.words[0]!.piece), ['thanh', 'toán']);
  const decomposed = (await find('rồi')).words[0]!;
  assert.deepEqual([decomposed.itemId, marked(decomposed.piece)[0]!.normalize('NFC')], ['v2', 'rồi'], 'marks that stand apart belong to their letter');
});

test('what was asked and answered is found, not what tools printed, agents thought, or helpers said', async () => {
  house.addChat('kinds');
  talk('kinds', asks('k1', 'Where is the walrus?'), { type: 'thought', itemId: 'k2', full: 'walrus' },
    { type: 'act', itemId: 'k3', act: { kind: 'run', command: 'walrus' }, state: 'ok', output: { text: 'walrus' } },
    { ...says('k4', 'walrus'), parent: 'k3' } as AgentEvent, says('k5', 'The walrus is in walruses.ts, not in seawalrus'));
  const found = await find('walrus');
  assert.deepEqual(found.words.map(({ chatId, places }) => [chatId, places]), [['kinds', 2]]);
  const [answer] = (await find('walrus not')).words;
  assert.deepEqual([answer!.itemId, answer!.who, answer!.chatId, answer!.adapter, answer!.title, marked(answer!.piece)], ['k5', 'agent', 'kinds', 'scripted', 'Chat kinds', ['walrus', 'walrus', 'not']], 'only where a word begins');
});

test('what the app told an agent is no words of a person, and is not found', async () => {
  house.addChat('told');
  for (const id of ['n2', 'n3']) house.store.outbox.add('told', { id, text: 'x', files: [], from: 'app' }, 1);
  talk('told', asks('n1', 'Count the axolotls'), asks('n2', 'The person wants you to go on with the goal "axolotl".'));
  assert.deepEqual((await find('axolotl')).words.map(({ itemId, places }) => [itemId, places]), [['n1', 1]]);
  house.tell('told', { type: 'turn-began', turnId: 'runs' }, asks('n3', 'You ended your turn, but axolotl'));
  assert.equal((await find('axolotl')).words[0]!.places, 1, 'nor while the turn runs');
});

test('words of a turn that still runs are there already; those that were taken back are not', async () => {
  house.addChat('live');
  house.tell('live', { type: 'turn-began', turnId: 'live-1' }, asks('l1', 'Look for the quokka'));
  assert.deepEqual(ids(await find('quokka')), ['l1']);
  house.tell('live', { type: 'turn-over', turnId: 'live-1', how: 'done' });
  assert.deepEqual(ids(await find('quokka')), ['l1']);
  house.store.rewind('live', 'l1');
  assert.deepEqual(ids(await find('quokka')), []);
});

test('a chat stands once with the number of its places, in one project if it was named, and none of a project that was taken off', async () => {
  house.addChat('many');
  house.addChat('other', { projectId: 'q', title: 'Narwhal in q' });
  talk('many', ...[1, 2, 3].map((n) => asks(`m${n}`, `narwhal ${n}`)));
  talk('other', asks('o1', 'a narwhal'));
  assert.deepEqual((await find('narwhal')).words.map(({ chatId, places }) => [chatId, places]).sort(), [['many', 3], ['other', 1]]);
  const inQ = await find('narwhal', 'q');
  assert.deepEqual([ids(inQ), inQ.chats.map(({ chatId }) => chatId)], [['o1'], ['other']]);
  house.store.shown.setOff('q', 1);
  const without = await find('narwhal');
  assert.deepEqual([without.words.length, without.chats], [1, []]);
  assert.equal((await house.ask('/api/find?words=narwhal&project=q', { token })).status, 404);
  house.store.shown.setOff('q', null);
});

test('of a word that stands everywhere thirty chats are told at a time, until all were, and more names than a page shows', async () => {
  for (let n = 0; n < 45; n++) {
    house.addChat(`tapir${n}`, { title: `Tapir ${n}` });
    talk(`tapir${n}`, asks(`t${n}a`, 'a tapir'), says(`t${n}b`, 'the tapir'), asks(`t${n}c`, 'tapir'));
  }
  const { chats, words, more } = await find('tapir');
  assert.deepEqual([chats.length, words.length, more], [45, 30, true]);
  const { body: rest } = await house.ask('/api/find?words=tapir&skip=30', { token });
  assert.deepEqual([rest.words.length, rest.more], [15, false]);
  assert.equal(new Set([...words, ...rest.words].map(({ chatId }) => chatId)).size, 45, 'each once');
  assert.equal((await find('ta')).words.length, 30, 'two letters are enough');
});

test('the better and the later come first; a name that begins with the words leads', async () => {
  const day = 24 * 60 * 60_000;
  const now = Date.now();
  for (const [id, age, text] of [['old', 200, 'ocelot cat'], ['new', 1, 'ocelot cat'], ['thin', 1, `ocelot ${'and much more '.repeat(200)}cat`]] as const) {
    house.addChat(id, { title: `${id} ocelot`, changedAt: now - age * day });
    house.store.foldEvents(id, 0, [{ seq: 1, at: now - age * day, event: asks(`${id}-1`, text) }]);
  }
  const order = ids(await find('ocelot cat'));
  assert.deepEqual([order[0], order.length], ['new-1', 3], 'before one that is as good and old, and one that is as new and says it in passing');
  house.addChat('named', { title: 'Ocelot first', changedAt: 1 });
  assert.equal((await find('ocelot')).chats[0]!.chatId, 'named');
});

test('goals are found by name and by wish', async () => {
  const goal = { projectId: 'p', leadChatId: 'vi', cutFrom: null, state: 'working' as const, round: 1, question: null, capShare: null, usedShare: null, land: { how: 'commit' as const, into: null, after: null }, folder: '/w', branch: null, base: null, createdAt: 1, changedAt: 1, endedAt: null };
  house.store.goals.add({ ...goal, id: 'g1', title: 'The café list opens fast', wish: 'x' });
  house.store.goals.add({ ...goal, id: 'g2', title: 'Other', wish: 'Open the café list\nunder 17 ms' });
  const { goals } = await find('cafe list');
  assert.deepEqual(goals.map(({ goalId, wish }) => [goalId, wish && marked(wish)]), [['g1', null], ['g2', ['café', 'list']]]);
  assert.equal(goals[1]!.wish!.text, 'Open the café list under 17 ms');
});

test('a piece of a long text shows the place where the words stand together, whole words, and marks fit it', async () => {
  house.addChat('long');
  talk('long', asks('p1', `pangolin ${'filler words 🐾 here '.repeat(100)}the pangolin eats termites${' and so on'.repeat(100)}`), asks('p2', `${'x'.repeat(5000)} pangolin${'y'.repeat(5000)}`));
  const { words } = await find('pangolin termites');
  assert.equal(words.length, 1);
  const { piece } = words[0]!;
  assert.deepEqual(marked(piece), ['pangolin', 'termites']);
  assert.ok(piece.text.length < 230 && piece.text.startsWith('…') && piece.text.endsWith('…') && piece.text.isWellFormed(), piece.text);
  for (const hit of (await find('pangolin')).words) assert.ok(marked(hit.piece).every((text) => text === 'pangolin') && hit.piece.text.length < 6000);
});

test('a piece says what stands there, not how it is drawn; what was found only in a sign of it stands there as it is', async () => {
  house.addChat('drawn');
  talk('drawn', asks('d1', '## The fees\n\n| Item | Where |\n|---|---|\n| **Quokka fee** | `src/fee.js` |\n\n- see [the list](https://fees.example/wombat)'));
  const textOf = async (words: string) => (await find(words)).words[0]!.piece.text.trim();
  assert.match(await textOf('quokka'), /^The fees\s+Item, Where\s+Quokka fee, src\/fee\.js\s+see the list$/);
  assert.match(await textOf('wombat'), /\(https:\/\/fees\.example\/wombat\)/);
});

test('Chinese and Japanese are found in the middle of a sentence, by one letter too, and marked there', async () => {
  house.addChat('ja', { title: '時刻表の並べ替え' });
  talk('ja', asks('j1', 'ボートの時刻表を並べ替えました'), says('j2', '出発順にしました。表、時刻はそのままです'), says('j3', '把PDFファイル放到桌面上'));
  const all = async (words: string) => (await find(words)).words.map(({ itemId, piece }) => [itemId, ...marked(piece)]);
  assert.deepEqual(await all('時刻表'), [['j1', '時刻表']]);
  assert.deepEqual([(await find('時刻')).words[0]!.places, (await all('時刻'))[0]![1]], [2, '時刻']);
  assert.deepEqual(await all('ボート 刻表 時刻'), [['j1', 'ボート', '時刻表']], 'what overlaps is one mark');
  assert.deepEqual(await all('表時'), [], 'not over a comma');
  assert.deepEqual([await all('桌'), await all('ファイ'), await all('pdf'), await all('PDFフ'), await all('df')], [[['j3', '桌']], [['j3', 'ファイ']], [['j3', 'PDF']], [['j3', 'PDFフ']], []]);
  assert.deepEqual([await all('が'.normalize('NFD')), await all('ボ'.normalize('NFD'))], [[], [['j1', 'ボ']]]);
  assert.deepEqual((await find('刻')).chats.map(({ chatId, title }) => [chatId, ...marked(title)]), [['ja', '刻']]);
  house.tell('ja', { type: 'turn-began', turnId: 'ja-live' }, asks('j4', '明日の天気'));
  assert.deepEqual(await all('天気'), [['j4', '天気']], 'also while its turn runs');
  house.tell('ja', { type: 'turn-over', turnId: 'ja-live', how: 'done' });
});

test('a piece of a long text without spaces shows what stands around the place', async () => {
  house.addChat('zh');
  talk('zh', asks('z1', `${'前面的话很长'.repeat(100)}渡轮时刻表${'后面的话也长'.repeat(100)}`));
  const { piece } = (await find('时刻表')).words[0]!;
  assert.deepEqual(marked(piece), ['时刻表']);
  assert.match(piece.text, /^….*话很长渡轮时刻表后面的话.*…$/);
  assert.ok(piece.text.length > 150 && piece.text.length < 230, piece.text);
});

test('Korean is found by how a word begins', async () => {
  house.addChat('ko');
  talk('ko', asks('o1', '배 시간표를 정리했어요'), asks('o2', '시간표'.normalize('NFD')));
  for (const words of ['시간', '시간표', '시간'.normalize('NFD')]) assert.equal((await find(words)).words[0]!.places, 2, words);
  assert.deepEqual(ids(await find('간표')), []);
});

test('signs of the search language are only letters, and one letter finds nothing', async () => {
  for (const words of ['', ' ', 'a', '"', '*', 'a" OR "b', 'NEAR(', 'text:x', '-', '(((', '\0', '%_', 'NOT walrus)']) await find(words);
  assert.deepEqual(await find('w'), { chats: [], goals: [], words: [], more: false, outside: [], moreOutside: false });
  assert.equal((await find('"walrus" *')).words[0]!.places, 2);
});

test('a question beside a chat is found once somebody has opened it as a chat of its own', async () => {
  house.addChat('beside', { title: 'Beside: the numbat' });
  talk('beside', asks('b1', 'How long is a numbat?'));
  house.store.settings.set('beside', askedBeside, true);
  assert.equal(house.store.chats.lines(['beside'])[0]!.isBeside, true);
  const none = await find('numbat');
  assert.deepEqual([none.chats, none.words], [[], []]);
  house.store.settings.set('beside', askedBeside, null);
  assert.deepEqual([(await find('numbat')).chats.length, (await find('numbat')).words.length], [1, 1]);
});
