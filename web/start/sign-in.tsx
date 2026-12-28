import { ScanQrCode } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { z } from 'zod';
import { Brand } from '../frame/brand.tsx';
import { desktop } from '../frame/desktop.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import { hmac } from '../live/hmac.ts';
import { isOverWifi, keepKey, programThere } from '../live/key.ts';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { codeIn, isInstalled, isThisComputer, leaveCode, noteScanned, scannedWith, shouldInstallFirst, takeCode, takeLeftCode, written } from './code.ts';
import { Scan, useCanScan } from './scan.tsx';
import './sign-in.css';

const PairedSchema = z.object({ device: z.object({ id: z.string(), name: z.string() }), key: z.string().optional() });

/** On an iPhone the code is better kept for the app on the Home Screen: only that one can ring. */
export function ToHomeScreen({ code, answer, onHere }: { code: string; answer: string; onHere: () => void | Promise<void> }) {
  return (
    <main className="sign-in">
      <Brand />
      <h1>{t('frame.toHomeScreen')}</h1>
      <p>{t('frame.toHomeScreenHow')}</p>
      <code className="code-shown" dir="ltr">{written(code)}</code>
      <Button label={answer} onPress={onHere} />
      <small>{t('frame.toHomeScreenWhy')}</small>
    </main>
  );
}

/** The door: a code of a device that is already in. No name, no password. `wasIn`: this one was, and was signed out. */
export function SignIn({ wasIn }: { wasIn: boolean }) {
  const [text, setText] = useState('');
  const [trouble, setTrouble] = useState<string | null>(null);
  const [isGoing, setGoing] = useState(false);
  const [waits, setWaits] = useState<string | null>(null);
  const going = useRef(false);
  const field = useRef<HTMLInputElement>(null);
  /** Somebody who wanted to go in here is not sent to the Home Screen again. */
  const isHere = useRef(false);
  const canScan = useCanScan();
  const [isScanning, setScanning] = useState(false);

  const enter = useCallback(async (code: string) => {
    // A code works once: the second answer would say "does not work" over a sign-in that did.
    if (going.current || !code) return;
    const shared = scannedWith(code);
    // Typed, it would go over the air for all to read, and the computer does not take it.
    if (isOverWifi() && !shared) return void setTrouble(t('frame.scanThere'));
    going.current = true;
    setGoing(true);
    setTrouble(null);
    try {
      const { key = shared && hmac(shared, 'key') } = await ask(PairedSchema, '/api/pair', { method: 'POST', body: { code, ...(shared && { proof: hmac(shared, `pair ${code}`) }) } });
      if (key) keepKey(key);
      here().connection.connect();
    } catch (error) {
      const isRefused = (error as { code?: string }).code === 'bad-code';
      setTrouble(isRefused ? t('frame.badCode') : t('frame.codeNotSent'));
      going.current = false;
      setGoing(false);
      // One that never got there is as good as before. Of a wrong one a letter is put right, or the next one takes its place.
      flushSync(() => setText(written(code)));
      field.current?.focus();
      if (isRefused) field.current?.select();
    }
  }, []);
  const begin = useCallback((code: string) => {
    if (!shouldInstallFirst() || isHere.current || !code) return enter(code);
    leaveCode(code);
    setWaits(code);
  }, [enter]);

  useEffect(() => {
    const look = () => {
      const code = takeCode() ?? (isInstalled() ? takeLeftCode() : null);
      if (code) void begin(code);
    };
    look();
    // In the window of the desktop app nobody types a code. If that fails, the way of all others is open.
    desktop?.signIn().then(enter, () => setTrouble(t('frame.codeNotSent')));
    // The same link opened in a page that is already open changes only what stands behind the "#".
    addEventListener('hashchange', look);
    return () => removeEventListener('hashchange', look);
  }, [enter, begin]);

  if (waits) return <ToHomeScreen code={waits} answer={t('frame.signInHere')} onHere={() => { isHere.current = true; setWaits(null); return enter(waits); }} />;
  if (desktop && !trouble && !text) return null;
  return (
    <main className="sign-in">
      <Brand />
      <h1>{t('frame.signIn')}</h1>
      <p>{t(wasIn ? 'frame.signedOutWhy' : isOverWifi() ? 'frame.scanThere' : 'frame.whereCode')}</p>
      {/* On a first start nobody is signed in, so there are no settings to open. */}
      {isThisComputer() && <p>{t('frame.codeHere')} <code>{programThere()} pair</code></p>}
      {/* The button does not take the focus: on a phone the keyboard would go, and come again after a wrong code. */}
      <form onSubmit={(event) => { event.preventDefault(); void begin(codeIn(text)); }} onMouseDown={(event) => { if (!(event.target instanceof HTMLInputElement)) event.preventDefault(); }}>
        <label htmlFor="code">{t('frame.code')}</label>
        <input
          ref={field} id="code" value={text} dir="ltr" autoFocus autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} enterKeyHint="go"
          aria-invalid={trouble !== null || undefined} aria-describedby={trouble ? 'code-trouble' : undefined}
          onChange={(event) => { noteScanned(event.target.value); setText(written(codeIn(event.target.value))); setTrouble(null); }}
        />
        {trouble && <p id="code-trouble" role="alert">{trouble}</p>}
        <Button kind="main" label={t('frame.enter')} busy={isGoing && t('frame.entering')} off={codeIn(text).length < 8} onPress={() => begin(codeIn(text))} />
      </form>
      {isScanning
        ? <Scan onCode={(code) => { setScanning(false); void begin(code); }} onClose={() => setScanning(false)} />
        : canScan && <Button icon={ScanQrCode} label={t('frame.scan')} onPress={() => setScanning(true)} />}
      <small>{t('frame.codeOnce')}</small>
    </main>
  );
}
