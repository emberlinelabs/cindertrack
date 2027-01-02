import { ScanQrCode } from 'lucide-react';
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { z } from 'zod';
import { Brand } from '../frame/brand.tsx';
import { desktop } from '../frame/desktop.ts';
import { ask } from '../live/ask.ts';
import { here } from '../live/here.ts';
import { hmac } from '../live/hmac.ts';
import { byOurClock, isFromFar, isOverWifi, keepKey, meet, programThere } from '../live/key.ts';
import { Button } from '../parts/button.tsx';
import { OtpInput } from '../parts/otp-input.tsx';
import { moment, t, type WordKey } from '../words/words.ts';
import { codeIn, dropTicket, isInstalled, isThisComputer, leaveCode, newTicket, noteScanned, scannedWith, shouldInstallFirst, takeCode, takeLeftCode, ticketHere, written } from './code.ts';
import { Scan, useCanScan } from './scan.tsx';
import './sign-in.css';

const WaitsSchema = z.object({ words: z.string(), until: z.number() });
/** `waits`: from outside a good code only asks, and somebody who is in says yes to these words. */
const PairedSchema = z.object({ device: z.object({ id: z.string(), name: z.string() }).optional(), key: z.string().optional(), waits: WaitsSchema.optional() });
const looksEvery = 2000;
/** A phone without a network may wait for minutes to hear that it has none. */
const looksFor = 4000;
const codeOf = (error: unknown) => (error as { code?: string }).code;
const refusals: Record<string, WordKey> = { 'bad-code': 'frame.badCode', refused: 'frame.waits.refused', over: 'frame.waits.over' };

/** Shows the core a code; from outside with a ticket, by which this page alone is let in later. `last`: the code that was shown before it. */
async function show(code: string, last: string | null): Promise<z.infer<typeof PairedSchema>> {
  const shared = scannedWith(code);
  const before = ticketHere();
  // Not over Wi-Fi, where it could be read: the core never calls that far.
  const ticket = isFromFar() ? (before ?? newTicket()) : null;
  try {
    return await ask(PairedSchema, '/api/pair', { method: 'POST', body: { code, ...(shared && { proof: hmac(shared, `pair ${code}`) }), ...(ticket && { ticket }) } });
  } catch (error) {
    const why = codeOf(error);
    if (why === 'bad-code' && !ticket) {
      // The page may have been opened near and be outside by now, which only the core can tell. There no code is looked at without a ticket.
      await meet().catch(() => {});
      if (isFromFar()) return show(code, last);
    }
    if (why === 'refused' || why === 'over') {
      dropTicket();
      // That was said to a question of before, whose answer never came here. This code has not been looked at.
      if (before && last !== code) return show(code, code);
    }
    throw error;
  }
}

/** On an iPhone the code is better kept for the app on the Home Screen: only that one can ring. */
export function ToHomeScreen({ code, answer, onHere }: { code: string; answer: string; onHere: () => void | Promise<void> }) {
  return (
    <main className="sign-in">
      <Brand />
      <h1>{t('frame.toHomeScreen')}</h1>
      <p>{t(isFromFar() ? 'frame.toHomeScreenFar' : 'frame.toHomeScreenHow')}</p>
      <code className="code-shown" dir="ltr">{written(code)}</code>
      <Button label={answer} onPress={onHere} />
      <small>{t('frame.toHomeScreenWhy')}</small>
    </main>
  );
}

/** What is to be compared on two screens stands alone on this one. */
function Waits({ asks: { words, until } }: { asks: z.infer<typeof WaitsSchema> }) {
  return (
    <main className="sign-in">
      <Brand />
      <h1>{t('frame.waits.name')}</h1>
      <p>{t('frame.waits.how')}</p>
      <strong className="code-shown two-words" role="status"><bdi lang="en" dir="ltr">{words}</bdi></strong>
      <small>{t('frame.waits.until', { time: moment(byOurClock(until)) })}</small>
    </main>
  );
}

/** The door: a code of a device that is already in. No name, no password. `wasIn`: this one was, and was signed out. */
export function SignIn({ wasIn }: { wasIn: boolean }) {
  const [text, setText] = useState('');
  const [trouble, setTrouble] = useState<string | null>(null);
  const [isGoing, setGoing] = useState(false);
  const [waits, setWaits] = useState<string | null>(null);
  const [asks, setAsks] = useState<z.infer<typeof WaitsSchema> | null>(null);
  const isAsking = asks !== null;
  const going = useRef(false);
  const shown = useRef<string | null>(null);
  const field = useRef<HTMLInputElement>(null);
  /** Somebody who wanted to go in here is not sent to the Home Screen again. */
  const isHere = useRef(false);
  const canScan = useCanScan();
  const [isScanning, setScanning] = useState(false);

  const enter = useCallback(async (code: string) => {
    // A code works once: the second answer would say "does not work" over a sign-in that did.
    if (going.current || !code) return;
    const shared = scannedWith(code);
    const last = shown.current;
    shown.current = code;
    // Typed, it would go over the air for all to read, and the computer does not take it.
    if (isOverWifi() && !shared) return void setTrouble(t('frame.scanThere'));
    going.current = true;
    setGoing(true);
    setTrouble(null);
    try {
      const { key = shared && hmac(shared, 'key'), waits: question } = await show(code, last);
      if (question) return setAsks(question);
      dropTicket();
      if (key) keepKey(key);
      here().connection.connect();
    } catch (error) {
      const why = refusals[codeOf(error) ?? ''];
      setTrouble(t(why ?? 'frame.codeNotSent'));
      going.current = false;
      setGoing(false);
      // One that never got there is as good as before. Of a wrong one a letter is put right, or the next one takes its place.
      flushSync(() => setText(code));
      field.current?.focus();
      if (why) field.current?.select();
    }
  }, []);
  /** How the question of this page stands, if it has one. Whoever does not answer is asked again. */
  const lookAfter = useEffectEvent(async () => {
    const ticket = ticketHere();
    if (!ticket) return;
    try {
      const { key, waits: question } = await ask(PairedSchema, '/api/pair', { method: 'POST', body: { ticket }, signal: AbortSignal.timeout(looksFor) });
      if (question) return setAsks(question);
      dropTicket();
      if (key) keepKey(key);
      here().connection.connect();
    } catch (error) {
      const why = codeOf(error);
      const isTold = why === 'refused' || why === 'over';
      // Nobody answers, or the way is closed: then the question ends here when it does there. What was asked with stays, for a yes may lie there still.
      if (!isTold && (!asks || Date.now() < byOurClock(asks.until))) return;
      if (isTold) dropTicket();
      // One of last week is nobody's trouble any more.
      if (!asks) return;
      setTrouble(t(isTold ? refusals[why]! : 'frame.waits.gone'));
      setAsks(null);
      going.current = false;
      setGoing(false);
      setText('');
    }
  });
  useEffect(() => void lookAfter(), []);
  useEffect(() => {
    if (!isAsking) return;
    const timer = setInterval(() => void lookAfter(), looksEvery);
    // A phone that was put away does not count the time.
    const seen = () => { if (document.visibilityState === 'visible') void lookAfter(); };
    document.addEventListener('visibilitychange', seen);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', seen);
    };
  }, [isAsking]);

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

  if (asks) return <Waits asks={asks} />;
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
        <OtpInput
          ref={field} id="code" value={codeIn(text)} length={8} group={4} autoFocus autoComplete="one-time-code" autoCapitalize="characters" spellCheck={false} enterKeyHint="go"
          aria-invalid={trouble !== null || undefined} aria-describedby={trouble ? 'code-trouble' : undefined}
          onChange={(typed) => { noteScanned(typed); setText(codeIn(typed)); setTrouble(null); }}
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
