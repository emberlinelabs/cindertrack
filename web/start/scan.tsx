import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Button } from '../parts/button.tsx';
import { t } from '../words/words.ts';
import { codeIn, noteScanned } from './code.ts';

/** Reads codes in the browser itself; only some have it, and TypeScript does not know it yet. */
interface Reader { detect(from: HTMLVideoElement): Promise<{ rawValue: string }[]> }
const readerHere = () => (globalThis as { BarcodeDetector?: { new (of: { formats: string[] }): Reader; getSupportedFormats(): Promise<string[]> } }).BarcodeDetector;

/** Not on an iPhone: there the camera app reads the code and opens this page with it. */
export function useCanScan(): boolean {
  const [can, setCan] = useState(false);
  useEffect(() => {
    const Reader = readerHere();
    if (!Reader || !navigator.mediaDevices) return;
    Reader.getSupportedFormats().then((formats) => setCan(formats.includes('qr_code')), () => {});
  }, []);
  return can;
}

/** Any other code that comes before the camera is none of ours. */
const linkCode = (text: string) => {
  noteScanned(text);
  return text.includes('#in=') ? codeIn(text) : null;
};
const pause = 150;

/** What the camera sees, until there is a code of ours in it. */
export function Scan({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [isDark, setDark] = useState(false);
  const found = useEffectEvent(onCode);
  useEffect(() => {
    let isOver = false;
    let stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    async function look(screen: HTMLVideoElement): Promise<void> {
      stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      if (isOver) return stop();
      screen.srcObject = stream;
      await screen.play();
      const reader = new (readerHere()!)({ formats: ['qr_code'] });
      while (!isOver) {
        // A picture that is not there yet cannot be read.
        const code = (await reader.detect(screen).catch(() => [])).map(({ rawValue }) => linkCode(rawValue)).find(Boolean);
        if (code && !isOver) return found(code);
        await new Promise((next) => setTimeout(next, pause));
      }
    }
    look(video.current!).catch(() => {
      // Nothing is read from it any more, so its light goes out.
      stop();
      if (!isOver) setDark(true);
    });
    return () => {
      isOver = true;
      stop();
    };
  }, []);
  return (
    <div className="scan">
      {isDark ? <p role="alert">{t('frame.noCamera')}</p> : <><video ref={video} muted playsInline aria-label={t('frame.scanHere')} /><p>{t('frame.scanHere')}</p></>}
      <Button label={t('frame.stopScan')} onPress={onClose} />
    </div>
  );
}
