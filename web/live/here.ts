import { PageSchema, TopicSchema, type Page, type ServerFrame } from '../../protocol/wire.ts';
import { act, isSentAgain } from './act.ts';
import { answerNow, answersChanged, forgetAnswers, startAnswer } from './answers.ts';
import { createConnection, type Connection } from './connection.ts';
import { isStale, keepKey, lineToCore, meet, proof, toCore, whose } from './key.ts';
import { forgetLastSeen, toKeep, writeLastSeen, type LastSeen } from './last-seen.ts';
import { createLooks, type Looks } from './looks.ts';
import { createStore, type Store } from './store.ts';
import { forgetWritten } from './written.ts';

interface Live {
  store: Store;
  connection: Connection;
  looks: Looks;
  /** It began with what this device kept. */
  isBegun: boolean;
  end(): void;
}
/** The frame of the page is not drawn before these are known (`app.tsx`). */
const forFrame = ['/api/settings', '/api/agents'];
/** Writing it holds the page up on a phone. A page that is put away keeps it at once, so only one that crashes loses so much. */
const keptEvery = 60_000;
let live: Live | null = null;

type ShowFrame = Extract<ServerFrame, { type: 'show' }>;
const showing = new Set<(frame: ShowFrame) => void>();
/** An agent wants something to be seen: whoever draws the frame of the app hears it. Gives back what takes the listener off. */
export function onShow(listener: (frame: ShowFrame) => void): () => void {
  showing.add(listener);
  return () => void showing.delete(listener);
}

/** The line and the store of this page. */
export function here(): Live {
  if (!live) throw new Error('openLive has to be called first');
  return live;
}

async function pageOfCore(chatId: string, before: number, most: number): Promise<Page> {
  const answer = await toCore(`/api/chats/${encodeURIComponent(chatId)}/items?before=${before}&limit=${most}`);
  if (!answer.ok) throw new Error(`Older rows: ${answer.status}`);
  return PageSchema.parse(await answer.json());
}

/** Once, before anything is drawn. */
export function openLive({ open = (used: string) => lineToCore('/live', used), page = pageOfCore, ready, before = null }: { open?(used: string): WebSocket; page?: typeof pageOfCore; ready?: Promise<unknown>; /** What was told to the page before this one. */ before?: LastSeen | null } = {}): Live {
  closeLive();
  const store: Store = createStore({
    send: (frame) => live?.connection.send(frame),
    show: (chatId) => live?.connection.show(chatId),
    page,
    act,
  });
  if (before) {
    store.begin(before);
    for (const [where, value] of Object.entries(before.answers)) startAnswer(where, value);
  }
  const looks = createLooks((frame) => live?.connection.send(frame));
  let used = '';
  /** The sign-in this page has shown something of. */
  let its: string | null = null;
  /** The core has told something: before that there is nothing newer to keep. */
  let isFresh = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  /** The line broke: who answers next may be another core, to which the old proof says nothing. */
  let isInDoubt = false;
  const connection = createConnection({
    open() {
      // Beside the new line, so that nobody has to wait for it.
      if (isInDoubt) meet().then(() => (isInDoubt = false), () => {});
      return open((used = proof()));
    },
    isStale: () => isStale(used),
    known: store.known,
    hear(frame) {
      if (frame.type === 'changed') answersChanged(frame.topics);
      else if (frame.type === 'show') for (const listener of showing) listener(frame);
      else store.hear(frame);
      looks.hear(frame);
    },
    again: () => [...store.again(), ...looks.again()],
    changed(state) {
      if (state.is === 'signed-out') {
        forgetAnswers();
        forgetWritten();
        void forgetLastSeen();
        keepKey(null);
      }
      if (state.is === 'away') isInDoubt = its !== null;
      if (state.is === 'on') {
        its = whose();
        isFresh = true;
      }
      // What stands on the screen is as old as it was kept.
      if (state.is === 'away' && !isFresh && before) state = { ...state, since: before.at };
      // What changed meanwhile was told to nobody.
      if (state.is === 'on' && store.line().is === 'away') answersChanged(TopicSchema.options);
      store.setLine(state);
    },
    answered: store.answered,
    isSentAgain,
    gone: ({ chatId, message }) => store.dropWaiting(chatId, message.id),
    isStillOurs() {
      const now = whose();
      if (its === null || now === '' || now === its) return true;
      // Drafts, answers and lists of who was here before stand all over this page.
      location.reload();
      return false;
    },
    sight(isSeen) {
      if (!isSeen) keepNow();
      store.sight(isSeen);
    },
    ready,
    storage: localStorage,
  });
  const keepNow = () => {
    clearTimeout(timer);
    timer = undefined;
    if (!isFresh || store.line().is === 'signed-out' || its !== whose()) return;
    void writeLastSeen(toKeep({ of: its, at: Date.now(), ...store.told(), answers: Object.fromEntries(forFrame.flatMap((where) => { const value = answerNow(where); return value ? [[where, value]] : []; })) }));
  };
  store.subscribe(() => (timer ??= setTimeout(keepNow, keptEvery)));
  for (const { action, error } of connection.unanswered()) store.begins(action, error);
  live = { store, connection, looks, isBegun: before !== null, end: () => { isFresh = false; clearTimeout(timer); } };
  return live;
}

export function closeLive(): void {
  live?.end();
  live?.connection.close();
  live = null;
  forgetAnswers();
}
