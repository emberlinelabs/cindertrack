import { isFields } from './values.ts';

/**
 * What an agent's page may ask of the app, and nothing else: keep a value, tell its agent something, press one of its surface's own actions.
 * The other side of it is in `core/surfaces/page.ts`. Nothing the page says about itself is believed.
 */
export interface Bridged {
  /** A page nobody sees is hardly ever given time. */
  isSeen(): boolean;
  frame: HTMLIFrameElement;
  /** The page listens: it may be given its data and our colours. */
  onReady(): void;
  onSet(path: string, value: unknown): void;
  onTell(name: string, values: Record<string, unknown>): void;
  onRun(id: string): void;
  /** Somebody pressed a link in it. Where it leads is the page's word: it is shown, and nothing goes there by itself. */
  onLead(address: string): void;
  /** It does not answer any more, or never stops talking. */
  onLost(why: 'stopped' | 'flooded'): void;
  /** Once a second while it is seen, and lives. */
  onBeat(): void;
  /** It has taken in all that was said to it before. */
  onAnswer(): void;
}

const beat = 1000;
/** So many beats without an answer and it hangs. A page may think for a while. */
const mostSilent = 5;
/** On its way over a slow line it may take longer to say its first word. */
const mostOpening = 30;
/** More than a person or a drawing at every frame could need. */
const mostMessages = 600;
const betweenTells = 400;
const longestAddress = 8000;
/** For so long after a press a browser says that somebody has pressed. */
const pressLasts = 5000;

export function bridgeTo({ frame, isSeen, onReady, onSet, onTell, onRun, onLead, onLost, onBeat, onAnswer }: Bridged) {
  const ends = new AbortController();
  const { signal } = ends;
  let silent = 0;
  let isReady = false;
  let messages = 0;
  let ownPressAt = -Infinity;
  let focusedAt = -Infinity;

  /**
   * Whether a person has just pressed something in the page. The browser says that somebody pressed, but not where: so the focus has to be in the
   * page, and has to have gone there after the last press outside of it.
   */
  function isPressed(): boolean {
    const now = performance.now();
    return document.activeElement === frame && (navigator.userActivation?.isActive ?? true) && (focusedAt > ownPressAt || now - ownPressAt > pressLasts);
  }

  /** At most so often as a hand could. Of what comes faster the last one counts: where a slider was let go. */
  let last = -Infinity;
  let held: { act: () => void } | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function atHandSpeed(act: () => void): void {
    const wait = last + betweenTells - performance.now();
    if (wait <= 0 && !held) {
      last = performance.now();
      return act();
    }
    held = { act };
    timer ??= setTimeout(() => {
      timer = undefined;
      last = performance.now();
      const { act: go } = held!;
      held = null;
      go();
    }, Math.max(0, wait));
  }

  const isName = (value: unknown): value is string => typeof value === 'string' && value !== '' && value.length <= 200;
  const say = (message: object) => frame.contentWindow?.postMessage({ cindertrack: 1, ...message }, '*');

  function hear({ source, data }: MessageEvent): void {
    if (source === null || source !== frame.contentWindow || !isFields(data) || data.cindertrack !== 1) return;
    if (++messages > mostMessages) return lost('flooded');
    if (data.type === 'alive') {
      silent = 0;
      onAnswer();
    }
    else if (data.type === 'ready') {
      isReady = true;
      silent = 0;
      onReady();
    } else if (data.type === 'set' && isFields(data.set)) {
      for (const [path, value] of Object.entries(data.set)) if (/^\/./.test(path)) onSet(path, value ?? null);
    } else if (data.type === 'tell' && isName(data.name) && isPressed()) {
      const { name, values } = data;
      atHandSpeed(() => onTell(name, isFields(values) ? values : {}));
    } else if (data.type === 'run' && isName(data.id) && isPressed()) {
      const { id } = data;
      atHandSpeed(() => onRun(id));
    } else if (data.type === 'lead' && typeof data.address === 'string' && data.address !== '' && data.address.length <= longestAddress && isPressed()) {
      onLead(data.address);
    }
  }

  function lost(why: 'stopped' | 'flooded'): void {
    close();
    onLost(why);
  }

  const heart = setInterval(() => {
    messages = 0;
    // That is not its fault.
    if (!isSeen()) return;
    if (silent >= (isReady ? mostSilent : mostOpening)) return lost('stopped');
    silent++;
    onBeat();
    if (isReady) say({ type: 'alive' });
  }, beat);

  addEventListener('message', hear, { signal });
  for (const name of ['pointerdown', 'keydown']) addEventListener(name, () => (ownPressAt = performance.now()), { signal, capture: true });
  addEventListener('blur', () => { if (document.activeElement === frame) focusedAt = performance.now(); }, { signal });

  function close(): void {
    ends.abort();
    clearInterval(heart);
    clearTimeout(timer);
  }
  return {
    data: (data: unknown, actions: unknown) => say({ type: 'data', data: data ?? {}, actions }),
    look: (tokens: Record<string, string>) => say({ type: 'look', tokens }),
    ask: () => say({ type: 'alive' }),
    close,
  };
}
