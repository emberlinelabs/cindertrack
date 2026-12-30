import { layKeys } from './frame/keys.ts';
import { useEffect, useState } from 'react';
import { SettingsSchema } from '../protocol/services.ts';
import { useDevice } from './frame/device.ts';
import { wear, wornBy } from './frame/look.ts';
import { fetchTrack, Piece } from './frame/pieces.tsx';
import { go, usePlace } from './frame/place.ts';
import { fetchShape } from './frame/shape.ts';
import { Shell } from './frame/shell.tsx';
import { hasTrack } from './layouts/places.ts';
import { useAnswer } from './live/answers.ts';
import { here } from './live/here.ts';
import { useLineState, useLists } from './live/use-store.ts';
import { RingsAloud } from './rings/aloud.ts';
import { NoCore } from './start/away.tsx';
import { usePicking } from './start/begin-in.tsx';
import { leaveCode, shouldInstallFirst, takeCode } from './start/code.ts';
import { useCodeForHomeScreen } from './start/home-screen.ts';
import { SignIn, ToHomeScreen } from './start/sign-in.tsx';
import { askedByBrowser, setLanguage, t, wantWords } from './words/words.ts';

export function App() {
  const line = useLineState();
  const [wasIn, setWasIn] = useDevice('was-in', false);
  // What is shown while the line is away is old, but it is there; before the first line there is nothing.
  const [isKnown, setKnown] = useState(() => here().isBegun);
  if (line.is === 'on' && !isKnown) setKnown(true);
  if (line.is === 'signed-out' && isKnown) setKnown(false);
  useEffect(() => { if (line.is === 'on' && !wasIn) setWasIn(true); }, [line.is, wasIn, setWasIn]);

  // Then a refusal is all there may be to read, and it comes from the core.
  useEffect(() => { if (line.is === 'signed-out' || line.is === 'away') void wantWords(1); }, [line.is]);

  if (line.is === 'signed-out') return <SignIn wasIn={wasIn} />;
  if (!isKnown) return line.is === 'away' ? <NoCore /> : null;
  return <Inside />;
}

/** A code that came along although this device is in: it was meant for another one, or for the app on the Home Screen. */
function spareCode(): string | null {
  const code = takeCode();
  if (!code || !shouldInstallFirst()) return null;
  leaveCode(code);
  return code;
}

function Inside() {
  const place = usePlace();
  const { chats } = useLists();
  const { value: settings, error } = useAnswer(SettingsSchema, '/api/settings');
  const [hasBegun, setBegun] = useDevice('begun', false);
  const [drawn, setDrawn] = useState('');
  const [spare, setSpare] = useState(spareCode);
  useCodeForHomeScreen();
  const language = settings && (settings.values.language ?? askedByBrowser());
  useEffect(() => {
    if (!settings) return;
    wear(wornBy(settings.values));
    layKeys(settings.values.keys);
  }, [settings]);
  // The words are no state of React: whoever changes the language draws everything anew.
  useEffect(() => {
    if (!language) return;
    // What the settings want and the page has not brought along; on this device it may be the first time that they are known.
    const { shape, palette, layout } = settings.values;
    void Promise.all([setLanguage(language), fetchShape(shape, palette), hasTrack[layout] && fetchTrack()]).then(() => setDrawn(language));
  }, [language]);
  // A folder of another computer is chosen on the page of a new chat, so whoever goes there has begun.
  const [picking] = usePicking();
  useEffect(() => { if (picking) setBegun(true); }, [picking]);
  useEffect(() => { if (place.view === 'pair') go({ view: 'settings', page: 'devices' }, { replace: true }); }, [place]);

  // Until it is known how the page is to look, nothing is drawn that would change a moment later.
  if (language ? !drawn : !error) return null;
  // Beside the list `Shell` brings it.
  const knocks = <Piece is="Knocks" />;
  if (spare) return <><ToHomeScreen code={spare} answer={t('frame.goOnHere')} onHere={() => setSpare(null)} />{knocks}</>;
  if (chats.length === 0 && !hasBegun && !picking && (place.view === 'list' || place.view === 'new')) return <><Piece is="FirstStart" onBegun={() => setBegun(true)} />{knocks}</>;
  return <><Shell key={document.documentElement.lang} /><RingsAloud /></>;
}
