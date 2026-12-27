import { useEffect, useEffectEvent, useRef } from 'react';
import type { RingsFor } from '../../protocol/rings.ts';
import { SettingsSchema } from '../../protocol/services.ts';
import { usePlace } from '../frame/place.ts';
import { useAnswer } from '../live/answers.ts';
import { useLists } from '../live/use-store.ts';
import { languageNow, t } from '../words/words.ts';

/** What this device keeps; read when something happens, for it is changed on another screen. */
const isOn = (name: 'ring-sound' | 'ring-voice'): boolean => {
  try {
    return localStorage.getItem(`cindertrack.${name}`) === 'true';
  } catch {
    return false;
  }
};

/** Two notes for each: up for a question, higher for what is ready, down for what failed. No file, so nothing is loaded. */
const notes: Record<keyof RingsFor, [number, number]> = { asks: [660, 880], ready: [784, 1175], failed: [440, 330], done: [587, 784] };
let context: AudioContext | undefined;
/** A browser lets a page sound only after somebody has touched it. Until then nothing is heard. */
export function chime(what: keyof RingsFor): void {
  if (typeof AudioContext === 'undefined') return;
  context ??= new AudioContext();
  void context.resume();
  for (const [at, note] of notes[what].entries()) {
    const [tone, loud] = [context.createOscillator(), context.createGain()];
    const begins = context.currentTime + at * 0.13;
    tone.frequency.value = note;
    loud.gain.setValueAtTime(0.0001, begins);
    loud.gain.exponentialRampToValueAtTime(0.16, begins + 0.015);
    loud.gain.exponentialRampToValueAtTime(0.0001, begins + 0.32);
    tone.connect(loud).connect(context.destination);
    tone.start(begins);
    tone.stop(begins + 0.34);
  }
}
export function speak(name: string, what: keyof RingsFor): void {
  if (typeof speechSynthesis === 'undefined') return;
  const words = new SpeechSynthesisUtterance(t(`settings.rings.said.${what}`, { name }));
  words.lang = languageNow();
  speechSynthesis.speak(words);
}

/** With several windows open one of them is enough. */
function once(key: string, work: () => void): void {
  if (!navigator.locks) return work();
  void navigator.locks.request(`ring ${key}`, { ifAvailable: true }, async (lock) => {
    if (!lock) return;
    work();
    await new Promise((resolve) => setTimeout(resolve, 3_000));
  });
}

type Seen = Map<string, string>;

/** Sounds, and says the name, when a chat or goal has news while this page is open. It draws nothing. */
export function RingsAloud(): null {
  const { chats, goals } = useLists();
  const place = usePlace();
  const { value: settings } = useAnswer(SettingsSchema, '/api/settings');
  const before = useRef<Seen | null>(null);

  const hear = useEffectEvent((was: Seen | null, now: Seen) => {
    const its = settings?.values.ringsFor;
    // The first lists are no news, nor is what comes with older chats.
    if (!was || !its || (!isOn('ring-sound') && !isOn('ring-voice'))) return;
    const isBefore = (id: string) => 'chatId' in place && place.chatId === id && document.visibilityState === 'visible' && document.hasFocus();
    const found: { id: string; name: string; what: keyof RingsFor }[] = [];
    const silent = new Set(chats.filter(({ muted }) => muted).map(({ id }) => id));
    for (const { id, title, state, parentChatId, background } of chats) {
      const old = was.get(id);
      if (old === undefined || old === state || isBefore(id) || silent.has(id) || silent.has(parentChatId ?? '')) continue;
      const what = state === 'asking' ? 'asks' : state === 'lost' ? 'failed' : state === 'resting' && old === 'working' && background.length === 0 && parentChatId === null ? 'done' : null;
      if (what) found.push({ id, name: title, what });
    }
    for (const { id, title, state, leadChatId } of goals) {
      const old = was.get(id);
      if (old === undefined || old === state || isBefore(leadChatId) || silent.has(leadChatId)) continue;
      if (state === 'ready' || state === 'needs-you') found.push({ id, name: title, what: state === 'ready' ? 'ready' : 'asks' });
    }
    const [first] = found.filter(({ what }) => its[what]);
    if (first) once(`${first.id} ${now.get(first.id)}`, () => {
      if (isOn('ring-sound')) chime(first.what);
      if (isOn('ring-voice')) speak(first.name, first.what);
    });
  });
  useEffect(() => {
    const now: Seen = new Map([...chats, ...goals].map(({ id, state }) => [id, state]));
    hear(before.current, now);
    before.current = now;
  }, [chats, goals]);
  return null;
}
