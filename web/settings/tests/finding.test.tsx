import { act as inReact, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import { languageTags, type Language } from '../../../protocol/languages.ts';
import { go, takeLinks, usePlace } from '../../frame/place.ts';
import { answersChanged } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { openFake } from '../../live/tests/help.ts';
import { setLanguage, t, type WordKey } from '../../words/words.ts';
import { calledOfAgent, homes, pages } from '../pages.tsx';
import { Settings } from '../settings.tsx';
import { agent, agentsOf, coreOf, keepsSettings } from './help.ts';

function Shown() {
  const place = usePlace();
  return <Settings page={place.view === 'settings' ? place.page : undefined} />;
}
let endLinks = () => {};
beforeEach(() => {
  openLive({ open: openFake });
  endLinks = takeLinks();
  coreOf({ '/api/agents': agentsOf(agent('claude', 'Claude')), ...keepsSettings() });
});
afterEach(() => {
  endLinks();
  closeLive();
  vi.unstubAllGlobals();
});
async function open(language: Language, page?: string): Promise<void> {
  await setLanguage(language);
  go({ view: 'settings', page });
  render(<Shown />);
  await screen.findByRole('link', { name: /Claude/ });
}
const shown = () => screen.queryAllByRole('link').flatMap((link) => /^\/settings\/([\w-]+)$/.exec(link.getAttribute('href') ?? '')?.[1] ?? []);
function look(words: string): string[] {
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: words } });
  return shown();
}

/** Where each of the twenty words of a line below has to lead. */
const lead = ['notifications', 'look', 'look', 'look', 'look', 'server', 'server', 'devices', 'agent-claude', 'agent-claude', 'rules', 'projects', 'keys', 'notifications', 'stats', 'tools', 'space', 'copies', 'devices', 'api'];
/** As somebody types them who knows none of our names: notification, theme, dark, language, font, update, restart, password, sign in, model, permission, hook, shortcut, sound, cost, terminal, delete, history, phone, API key. */
const words: Record<Language, string> = {
  en: 'notification, theme, dark, language, font, update, restart, password, sign in, model, permission, hook, shortcut, sound, cost, terminal, delete, history, phone, api key',
  vi: 'thông báo, giao dien, tối, ngôn ngữ, phông chữ, cập nhật, khoi dong lai, mật khẩu, đăng nhập, model, quyền, hook, phím tắt, âm thanh, chi phí, terminal, xóa, lịch sử, điện thoại, api key',
  de: 'benachrichtigung, design, dunkel, sprache, schrift, aktualisieren, neustart, passwort, anmelden, modell, berechtigung, hook, tastatur, ton, kosten, terminal, löschen, verlauf, handy, api-schlüssel',
  es: 'notificacion, tema, oscuro, idioma, fuente, actualizar, reiniciar, contraseña, iniciar sesión, modelo, permiso, hook, atajo, sonido, coste, terminal, eliminar, historial, teléfono, clave de api',
  fr: 'notification, thème, sombre, langue, police, mise à jour, redémarrer, mot de passe, connexion, modèle, permission, hook, raccourci, son, coût, terminal, supprimer, historique, téléphone, clé api',
  it: 'notifica, tema, scuro, lingua, carattere, aggiornamento, riavvia, password, accedi, modello, permess, hook, tastiera, suono, costo, terminale, elimina, cronologia, telefono, chiave api',
  'pt-BR': 'notificação, tema, escuro, idioma, fonte, atualizar, reiniciar, senha, entrar, modelo, permissão, hook, atalho, som, custo, terminal, excluir, histórico, celular, chave de api',
  id: 'notifikasi, tema, gelap, bahasa, huruf, pembaruan, mulai ulang, kata sandi, masuk, model, izin, hook, pintasan, suara, biaya, terminal, hapus, riwayat, ponsel, kunci api',
  cs: 'oznámení, motiv, tmavý, jazyk, písmo, aktualizace, restart, heslo, přihlásit, model, oprávnění, hook, zkratka, zvuk, náklady, terminál, smazat, historie, telefon, klíč api',
  ru: 'уведомление, тема, темный, язык, шрифт, обновление, перезапустить, пароль, войти, модель, разрешение, hook, клавиатура, звук, стоимость, терминал, удалить, история, телефон, ключ api',
  tr: 'bildirim, tema, karanlık, dil, yazı tipi, güncelleme, yeniden başlat, şifre, giriş, model, izin, hook, kısayol, ses, maliyet, terminal, sil, geçmiş, telefon, api anahtarı',
  he: 'התראות, ערכת נושא, כהה, שפה, גופן, עדכון, הפעלה מחדש, סיסמה, התחברות, מודל, הרשאה, hook, מקלדת, צליל, עלות, טרמינל, מחיקה, היסטוריה, טלפון, מפתח api',
  ja: '通知, テーマ, ダーク, 言語, フォント, アップデート, 再起動, パスワード, ログイン, モデル, 権限, フック, ショートカット, 音, コスト, ターミナル, 削除, 履歴, スマートフォン, apiキー',
  ko: '알림, 테마, 다크, 언어, 글꼴, 업데이트, 재시작, 비밀번호, 로그인, 모델, 권한, 훅, 단축키, 소리, 비용, 터미널, 삭제, 기록, 휴대폰, api 키',
  'zh-CN': '通知, 主题, 深色, 语言, 字体, 更新, 重启, 密码, 登录, 模型, 权限, 钩子, 快捷键, 声音, 费用, 终端, 删除, 历史, 手机, api 密钥',
  'zh-TW': '通知, 主題, 深色, 語言, 字型, 更新, 重新啟動, 密碼, 登入, 模型, 權限, 掛鉤, 快捷鍵, 聲音, 費用, 終端機, 刪除, 歷史, 手機, api 金鑰',
};
for (const language of languageTags) {
  test(`the twenty most usual words lead to their page: ${language}`, async () => {
    await open(language);
    const missed = words[language].split(', ').flatMap((word, at) => (look(word).includes(lead[at]!) ? [] : [`${word}: ${lead[at]}`]));
    expect(words[language].split(', ').length).toBe(lead.length);
    expect(missed).toEqual([]);
    for (const { id } of pages) expect(t(`settings.also.${id}` as WordKey), id).not.toContain('settings.also');
  });
}

test('a page found by another name says by which; the name of a group brings all of it', async () => {
  await open('en');
  expect(look('push')).toContain('notifications');
  expect(screen.getByRole('link', { name: /Notifications/ }).textContent).toContain('push');
  expect([...new Set(look('this computer'))]).toEqual(homes.filter(({ group }) => group === 'machine').flatMap((home) => home.pages));
  expect(look('no such thing')).toEqual([]);
});

/** What is under the entry of a page: the rows its hits lead to. */
const rowsOf = (page: string) => screen.queryAllByRole('link').filter((link) => link.className === 'found' && link.getAttribute('href') === `/settings/${page}`).map((link) => link.textContent);
const marked = () => document.querySelector<HTMLElement>('.leaf [data-found]');

test.each([
  ['notifications', 'notifications', ['Show notifications', 'On this device']], ['push', 'notifications', ['On this device']], ['alerts', 'notifications', ['On this device']], ['sound', 'notifications', ['Play a sound']],
  ['dark mode', 'look', ['Light and dark']], ['light mode', 'look', ['Light and dark']], ['theme', 'look', ['Light and dark']],
  ['archive', 'chat', ['Archive', 'Archive chats nobody touches', 'Archive a chat once its work has landed']], ['old chats', 'chat', ['Archive chats nobody touches', 'Archive a chat once its work has landed']],
  ['credits', 'agent-claude', ['API credits']], ['another agent', 'add-agent', ['Another agent']],
  ['sign out', 'agent-claude', ['Account']], ['log out', 'agent-claude', ['Account']], ['default model', 'agent-claude', ['New chats begin with']],
  ['data folder', 'space', ['Data folder']], ['backup', 'space', ['Data folder']], ['folders left out', 'outside', ['Folders left out']],
] as const)('"%s" leads to its row on %s, not only to the page', async (word, page, rows) => {
  await open('en');
  expect(look(word)).toContain(page);
  expect(rowsOf(page)).toEqual(rows);
});

test.each(languageTags)('the names of rows lead to a row in every language: %s', async (language) => {
  await open(language);
  for (const { id, called = [] } of [...pages, { id: 'agent-claude', called: calledOfAgent }]) for (const { names, rows } of called) for (const word of t(names).split(/[,、]\s*/)) {
    look(word);
    expect(rowsOf(id), word).toEqual(expect.arrayContaining(rows.map((key) => t(key))));
  }
});

test('Enter opens the marked hit, the first one at the beginning, and the arrow keys move the mark', async () => {
  await open('en');
  const field = screen.getByRole('searchbox');
  const now = () => document.getElementById(field.getAttribute('aria-activedescendant') ?? '')?.textContent;
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(location.pathname, 'nothing was looked for').toBe('/settings');
  look('dark mode');
  expect(now()).toMatch(/^Appearance/);
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(now()).toBe('Light and dark');
  fireEvent.keyDown(field, { key: 'ArrowDown' });
  expect(now(), 'behind the last one comes the first').toMatch(/^Appearance/);
  fireEvent.keyDown(field, { key: 'ArrowUp' });
  expect(now()).toBe('Light and dark');
  look('old chats');
  expect(now(), 'another word begins at its first hit').toMatch(/^Chat/);
  // It was found by its rows alone, so it leads to the first of them and not to the top of the page.
  fireEvent.keyDown(field, { key: 'Enter' });
  await waitFor(() => expect(marked()?.textContent).toMatch(/^Archive chats nobody touches/));
  expect(location.pathname).toBe('/settings/chat');
});

test('rules in an agent\'s own files and work at its maker are found on the page of the agent that has them, and the fold opens for them', async () => {
  const rules = { places: [{ side: 'person', place: 0, file: '/h/settings.json', isOrdered: false, version: 'v', trouble: null, rows: [] }] };
  coreOf({
    '/api/agents': agentsOf(agent('claude', 'Claude', { hasRules: true }), agent('codex', 'Codex', { hasCloud: true })), ...keepsSettings(),
    '/api/agent-files/rules?agent=claude': rules, '/api/agent-files/habits?agent=codex': { habits: null, cloud: true },
  });
  await open('en');
  await screen.findByRole('link', { name: /Codex/ });
  for (const [word, page, other, row] of [['own files', 'agent-claude', 'agent-codex', 'Permission rules in Claude’s own files'], ['cloud', 'agent-codex', 'agent-claude', 'Codex Cloud']] as const) {
    look(word);
    expect([rowsOf(page), rowsOf(other)]).toEqual([[row], []]);
    fireEvent.click(screen.getByRole('link', { name: row }));
    await waitFor(() => expect(marked()?.querySelector('h2')?.textContent).toBe(row));
  }
});

test('Enter that ends a word in another script opens nothing', async () => {
  await open('en');
  look('archive');
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter', isComposing: true });
  // Safari says it with this code alone, once the word is done.
  fireEvent.keyDown(screen.getByRole('searchbox'), { key: 'Enter', keyCode: 229 });
  expect(location.pathname).toBe('/settings');
});

test('the mark stays on the list when it gets shorter, and is told to the field only when it moves', async () => {
  let agents = [agent('claude', 'Claude'), agent('codex', 'Codex')];
  coreOf({ '/api/agents': () => agentsOf(...agents), ...keepsSettings() });
  await open('en');
  await screen.findByRole('link', { name: /Codex/ });
  const field = screen.getByRole('searchbox');
  look('credits');
  for (let step = 0; step < 3; step++) fireEvent.keyDown(field, { key: 'ArrowDown' });
  const marked = () => document.querySelectorAll<HTMLElement>('[data-marked]');
  expect([...marked()].map((one) => one.getAttribute('href'))).toEqual(['/settings/agent-codex']);
  const told = vi.spyOn(field, 'setAttribute');
  const taken = vi.spyOn(field, 'removeAttribute');
  agents = [agent('claude', 'Claude', { version: '2.0' }), agent('codex', 'Codex')];
  await inReact(async () => answersChanged(['agents']));
  expect([...told.mock.calls, ...taken.mock.calls].filter(([name]) => name === 'aria-activedescendant')).toEqual([]);
  agents = agents.slice(0, 1);
  await inReact(async () => answersChanged(['agents']));
  await waitFor(() => expect(screen.queryByRole('link', { name: /Codex/ })).toBe(null));
  expect(field.getAttribute('aria-activedescendant')).toBe(marked()[0]!.id);
  fireEvent.keyDown(field, { key: 'Enter' });
  expect(location.pathname).toBe('/settings/agent-claude');
});

test('what asked the person is found by its old name, on the page of the rules', async () => {
  await open('en');
  expect(look('what asked you')).toEqual(['rules', 'rules']);
  expect(look('usage')).toContain('stats');
});

test('the agents stand first; keys of the keyboard and keys for programs have names of their own', async () => {
  await open('en');
  expect(shown()[0]).toBe('agent-claude');
  look('key');
  expect(screen.getByRole('link', { name: 'Keyboard shortcuts' }).getAttribute('href')).toBe('/settings/keys');
  expect(screen.getByRole('link', { name: 'Keys for programs (API)' }).getAttribute('href')).toBe('/settings/api');
});

test('an address that leads nowhere shows the first page and says so', async () => {
  for (const page of ['no-such-page', 'agent-nobody', 'no:thing']) {
    await open('en', page);
    expect((await screen.findByText(/There is no such page/)).closest('[role=status]')).toBeTruthy();
    expect(screen.getByRole('heading', { level: 1, name: 'Workflow' })).toBeTruthy();
    expect(screen.getByRole('link', { name: 'Workflow' }).getAttribute('aria-current')).toBe('page');
    document.body.innerHTML = '';
  }
});

/** As a person of each language writes the one word; the other is Tailscale's own name for it. */
const internet: Record<Language, string> = {
  en: 'internet', vi: 'internet', de: 'internet', es: 'internet', fr: 'internet', it: 'internet', 'pt-BR': 'internet', id: 'internet', cs: 'internet', ru: 'интернет', tr: 'internet', he: 'אינטרנט', ja: 'インターネット', ko: '인터넷', 'zh-CN': '互联网', 'zh-TW': '網際網路',
};
test.each(Object.entries(internet) as [Language, string][])('in %s the way in from the internet is found', async (language, word) => {
  await open(language);
  for (const one of [word, 'funnel']) expect(look(one), one).toContain('devices');
});
