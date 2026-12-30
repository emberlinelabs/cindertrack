import { useState } from 'react';
import type { z } from 'zod';
import { KeySchema, type Schedule } from '../../protocol/rounds.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Dialog } from '../parts/dialog.tsx';
import { Line } from '../settings/pieces.tsx';
import { t } from '../words/words.ts';
import { addressOfOne } from './ask.ts';
import { useTrouble } from './schedule-page.tsx';

/** Address and key for a program that calls. The key is asked for only when it is wanted. */
export function CallPart({ schedule: { id, name, refusedCalls } }: { schedule: Schedule }) {
  const [known, setKnown] = useState<z.infer<typeof KeySchema> | null>(null);
  const [copied, setCopied] = useState('');
  const [isAsking, setAsking] = useState(false);
  const { trouble, attempt } = useTrouble();
  const read = (method: 'GET' | 'POST') => attempt(async () => setKnown(await ask(KeySchema, addressOfOne(id, '/key'), { method, ...(method === 'POST' && { body: {} }) })));
  const copy = (what: 'address' | 'key' | 'example') => attempt(async () => { await navigator.clipboard.writeText(known![what]); setCopied(what); });
  const copyButton = (what: 'address' | 'key' | 'example', label: string) => <Button label={copied === what ? t('schedule.copied') : label} onPress={() => copy(what)} />;
  return (
    <section className="leaf-part">
      <header><h2>{t('schedule.call')}</h2></header>
      <div className="leaf-rows">
        {trouble}
        {known ? (
          <>
            <Line name={t('schedule.address')} note={<code>{known.address}</code>}>{copyButton('address', t('schedule.copyAddress'))}</Line>
            <Line name={t('schedule.key')} note={<code>{known.key}</code>}>{copyButton('key', t('schedule.copyKey'))}</Line>
            <div className="leaf-acts">{copyButton('example', t('schedule.copyExample'))}<Button kind="bare" label={t('schedule.newKey')} onPress={() => setAsking(true)} /></div>
          </>
        ) : <div className="leaf-acts"><Button label={t('schedule.showKey')} onPress={() => read('GET')} /></div>}
        {refusedCalls.length > 0 && <p className="schedules-note">{t('schedule.refusedCalls', { what: refusedCalls.map(({ why, count }) => t(`schedule.refusedWhy.${why}`, { count })).join(', ') })}</p>}
        <p className="schedules-note">{t('schedule.callFar')}</p>
      </div>
      <Dialog
        name={t('schedule.newKeyName', { name })} open={isAsking} onClose={() => setAsking(false)}
        answers={<><Button label={t('schedule.cancel')} onPress={() => setAsking(false)} /><Button label={t('schedule.newKeyYes')} onPress={() => { setAsking(false); setCopied(''); return read('POST'); }} /></>}
      >
        <p>{t('schedule.newKeyWhy')}</p>
      </Dialog>
    </section>
  );
}
