import { act as inReact, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { undo } from '@codemirror/commands';
import { EditorView } from '@codemirror/view';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { farId } from '../../../protocol/machines.ts';
import type { SkillWordsWish } from '../../../protocol/services.ts';
import { keep } from '../../frame/kept.ts';
import { go, takeLinks, usePlace } from '../../frame/place.ts';
import { answersChanged, forgetAnswers } from '../../live/answers.ts';
import { closeLive, openLive } from '../../live/here.ts';
import { FakeSocket, openFake } from '../../live/tests/help.ts';
import { setLanguage } from '../../words/words.ts';
import { Settings } from '../settings.tsx';
import { agentsOf, coreOf, settings } from './help.ts';

const original = '# Keep it small';
/** A project of another computer. */
const over = farId('m'.repeat(12), 'p'.repeat(12));
/** A core that keeps the words of `lean`, as `core/skills/words.ts` does. */
function open(page: string, { replacedBy = null, isOld = false }: { replacedBy?: string | null; isOld?: boolean } = {}) {
  let own: string | null = null;
  let count = 0;
  let gate: Promise<void> | null = null;
  /** Held back until this is over; `lost`: done, and nobody hears of it. */
  let answers: { until?: Promise<void>; lost?: boolean } = {};
  const words = () => ({ text: own ?? original, version: `v${count}`, edited: own !== null });
  const sent = coreOf({
    '/api/agents': agentsOf(),
    '/api/settings': async () => (await gate, settings({ skills: settings().skills.map((skill) => ({ ...skill, ...(!isOld && { edited: false }), ...(skill.id === 'lean' && { replacedBy, ...(!isOld && { edited: own !== null }) }) })) })),
    '/api/settings/skills/lean': words,
    [`/api/settings/skills/lean?project=${encodeURIComponent(over)}`]: words,
    [`/api/settings?project=${encodeURIComponent(over)}`]: settings(),
    'POST /api/settings/skills/lean': async ({ version, text }: SkillWordsWish) => {
      if (version !== `v${count}`) return Response.json({ error: { code: 'changed', text: 'Somebody else.' } }, { status: 409 });
      own = text?.trim() ?? null;
      count++;
      const said = words();
      const { until, lost } = answers;
      await until;
      return lost ? Promise.reject(new TypeError('Failed to fetch')) : said;
    },
  });
  go({ view: 'settings', page });
  render(<Shown />);
  inReact(() => void FakeSocket.last.opens().says({ type: 'lists', whole: true, projects: [], chats: [], goals: [], gone: [] }));
  return { sent, now: words, fromElsewhere(text: string) { own = text; count++; answersChanged(['settings']); }, holdSettings(until: Promise<void>) { gate = until; }, answer(how: typeof answers) { answers = how; } };
}
function Shown() {
  const place = usePlace();
  return <Settings page={place.view === 'settings' ? place.page : undefined} />;
}
const editor = async () => EditorView.findFromDOM(await waitFor(() => {
  const found = document.querySelector<HTMLElement>('.cm-editor');
  if (!found) throw new Error('no editor yet');
  return found;
}))!;
const type = async (text: string) => {
  const view = await editor();
  inReact(() => view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, userEvent: 'input.type' }));
};
const shown = async () => (await editor()).state.doc.toString();
const focus = () => inReact(() => void dispatchEvent(new Event('focus')));
const canRestore = () => waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
const button = (name: string) => screen.findByRole('button', { name });
const press = async (name: string) => userEvent.click(await button(name));

let endLinks = () => {};
beforeEach(async () => {
  await setLanguage('en');
  openLive({ open: openFake });
  endLinks = takeLinks();
});
afterEach(() => {
  cleanup();
  keep('settings scope', null);
  endLinks();
  closeLive();
  forgetAnswers();
  vi.unstubAllGlobals();
});

test('a skill of ours is opened from its row, changed and saved, and its row then says that it was edited', async () => {
  const { sent, now } = open('work');
  await press('Change Lean code');
  expect(await screen.findByRole('heading', { name: 'Lean code', level: 1 })).toBeTruthy();
  expect(await shown()).toBe(original);
  expect((await button('Restore original')).getAttribute('aria-disabled')).toBe('true');
  await type('Mine.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(sent).toEqual([{ method: 'POST', where: '/api/settings/skills/lean', body: { version: 'v0', text: 'Mine.' } }]);
  expect(now().text).toBe('Mine.');
  await press('Workflow');
  expect(await screen.findByRole('switch', { name: 'Lean code (edited)' })).toBeTruthy();
  expect(screen.getByRole('switch', { name: 'Try it' })).toBeTruthy();
});

test('the original comes back at once, and the own words are a press away', async () => {
  const { now } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
  await type('Mine, and more.');
  await press('Restore original');
  expect(await screen.findByText('The original is used again')).toBeTruthy();
  expect([await shown(), now().edited]).toEqual([original, false]);
  expect(screen.queryByText('Not saved')).toBe(null);
  await press('Back to mine');
  expect(await shown()).toBe('Mine, and more.');
  await press('Save');
  await waitFor(() => expect(now().text).toBe('Mine, and more.'));
});

test('restored twice before the settings have heard of it, the own words are still the ones that come back', async () => {
  const { holdSettings } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
  const heard = Promise.withResolvers<void>();
  holdSettings(heard.promise);
  await press('Restore original');
  await screen.findByText('The original is used again');
  await press('Restore original');
  await press('Back to mine');
  expect(await shown()).toBe('Mine.');
  heard.resolve();
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
});

test('who restores words that were changed elsewhere meanwhile sees those first, beside words of their own', async () => {
  const { now, fromElsewhere } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
  fromElsewhere('From the phone.');
  await press('Restore original');
  expect(await screen.findByText(/^Not saved: /)).toBeTruthy();
  expect([await shown(), now().text]).toEqual(['From the phone.', 'From the phone.']);
  expect(screen.queryByRole('region', { name: 'This file was just changed elsewhere' })).toBe(null);

  await type('Mine again.');
  fromElsewhere('From the phone, later.');
  await press('Restore original');
  expect(await screen.findByRole('region', { name: 'This file was just changed elsewhere' })).toBeTruthy();
  expect([await shown(), now().text]).toEqual(['Mine again.', 'From the phone, later.']);
  await press('Save mine');
  await waitFor(() => expect(now().text).toBe('Mine again.'));
});

test('the own words that gave way to the original are still a press away after leaving the page', async () => {
  open('work:lean');
  await type('Mine.');
  await press('Save');
  await waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
  await press('Restore original');
  await screen.findByText('The original is used again');
  await press('Workflow');
  await press('Change Lean code');
  await press('Back to mine');
  expect(await shown()).toBe('Mine.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Back to mine' })).toBe(null);
});

test('words of the person stay a press away through a conflict and a restore after it', async () => {
  const { now, fromElsewhere } = open('work:lean');
  await editor();
  fromElsewhere('From the phone.');
  await type('Mine.');
  await press('Save');
  await press('Take the one on the computer');
  await waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
  await press('Restore original');
  await screen.findByText('The original is used again');
  await press('Back to mine');
  expect(await shown()).toBe('Mine.');
  await press('Save');
  await waitFor(() => expect(now().text).toBe('Mine.'));
});

test('that the original is used again is said no longer once somebody else has written', async () => {
  const { fromElsewhere } = open('work:lean');
  await type('Mine.');
  await press('Save');
  const restore = async () => {
    await waitFor(async () => expect((await button('Restore original')).getAttribute('aria-disabled')).toBe(null));
    await press('Restore original');
    await screen.findByText('The original is used again');
  };
  await restore();
  fromElsewhere('From the phone.');
  inReact(() => void dispatchEvent(new Event('focus')));
  await waitFor(async () => expect(await shown()).toBe('From the phone.'));
  expect(screen.queryByText('The original is used again')).toBe(null);

  await restore();
  await press('Workflow');
  fromElsewhere('From the phone, later.');
  await press('Change Lean code');
  await waitFor(async () => expect(await shown()).toBe('From the phone, later.'));
  expect(screen.queryByText('The original is used again')).toBe(null);
  await press('Back to mine');
  expect(await shown()).toBe('Mine.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
});

test('a restore of which no answer came takes no words along: they stand beside the original', async () => {
  const { answer, now } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await canRestore();
  answer({ lost: true });
  await press('Restore original');
  expect(await screen.findByText(/^Not saved: /)).toBeTruthy();
  answer({});
  focus();
  expect(await screen.findByRole('region', { name: 'This file was just changed elsewhere' })).toBeTruthy();
  expect([await shown(), now().edited]).toEqual(['Mine.', false]);
  await press('Save mine');
  await waitFor(() => expect(now().text).toBe('Mine.'));
});

test('who leaves the page while the original is on its way back finds their words there later', async () => {
  const { answer } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await canRestore();
  const answered = Promise.withResolvers<void>();
  answer({ until: answered.promise });
  await press('Restore original');
  await press('Workflow');
  await screen.findByRole('button', { name: 'Change Lean code' });
  await inReact(async () => answered.resolve());
  answer({});
  await press('Change Lean code');
  await waitFor(async () => expect(await shown()).toBe(original));
  await press('Back to mine');
  expect(await shown()).toBe('Mine.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
});

test.each([
  ['with words typed since, the newest are kept', 'Typed meanwhile.', false],
  ['and no answer came, the words are kept', null, true],
] as const)('who leaves while the original is on its way back, %s', async (_, typed, lost) => {
  const { answer } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await canRestore();
  const answered = Promise.withResolvers<void>();
  answer({ until: answered.promise, lost });
  await press('Restore original');
  if (typed) await type(typed);
  await press('Workflow');
  await screen.findByRole('button', { name: 'Change Lean code' });
  await inReact(async () => answered.resolve());
  answer({});
  await press('Change Lean code');
  await waitFor(async () => expect(await shown()).toBe(original));
  await press('Back to mine');
  expect(await shown()).toBe(typed ?? 'Mine.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
});

test('what is typed while the original is on its way back is kept before older words', async () => {
  const { answer, fromElsewhere } = open('work:lean');
  await type('Mine.');
  await press('Save');
  await canRestore();
  await press('Restore original');
  await screen.findByText('The original is used again');
  fromElsewhere('From the phone.');
  focus();
  await waitFor(async () => expect(await shown()).toBe('From the phone.'));
  await canRestore();
  const answered = Promise.withResolvers<void>();
  answer({ until: answered.promise });
  await press('Restore original');
  await type('Typed meanwhile.');
  await inReact(async () => answered.resolve());
  answer({});
  await screen.findByText('The original is used again');
  await press('Back to mine');
  expect(await shown()).toBe('Typed meanwhile.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
});

test('an empty line at the end is no other text: nobody is told of a change that was their own', async () => {
  const { answer } = open('work:lean');
  const answered = Promise.withResolvers<void>();
  answer({ until: answered.promise });
  await type('Mine.\n');
  await press('Save');
  await press('Workflow');
  await inReact(async () => answered.resolve());
  answer({});
  await press('Change Lean code');
  await waitFor(async () => expect((await shown()).trim()).toBe('Mine.'));
  expect(screen.queryByRole('region', { name: 'This file was just changed elsewhere' })).toBe(null);
  expect(screen.queryByText('Not saved')).toBe(null);
});

test('older words brought back over newer ones can be undone', async () => {
  open('work:lean');
  await type('Mine.');
  await press('Save');
  await canRestore();
  await press('Restore original');
  await screen.findByText('The original is used again');
  await type('Newer.');
  await press('Back to mine');
  expect(await shown()).toBe('Mine.');
  const view = await editor();
  inReact(() => void undo(view));
  expect(await shown()).toBe('Newer.');
  await press('Save');
  expect(await screen.findByText('Saved')).toBeTruthy();
});

test('what was written for another computer is not offered on this one', async () => {
  open('work:lean');
  await editor();
  inReact(() => go({ view: 'settings', page: 'work:lean', project: over }));
  await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([where]) => where === `/api/settings/skills/lean?project=${encodeURIComponent(over)}`)).toBe(true));
  await type('For over there.');
  expect(await screen.findByText('Not saved')).toBeTruthy();
  inReact(() => { keep('settings scope', null); go({ view: 'settings', page: 'work:lean' }); });
  await waitFor(async () => expect(await shown()).toBe(original));
  expect(screen.queryByText('Not saved')).toBe(null);
});

test('where the repository has its own, or an older core cannot change them, there is nothing to press', async () => {
  open('work', { replacedBy: '.agents/skills/lean' });
  expect(await button('Change Try it')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Change Lean code' })).toBe(null);
  cleanup();
  forgetAnswers();
  open('work', { isOld: true });
  await screen.findByRole('switch', { name: 'Try it' });
  expect(screen.queryByRole('button', { name: 'Change Try it' })).toBe(null);
});
