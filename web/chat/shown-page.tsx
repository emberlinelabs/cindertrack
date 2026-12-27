import { Eye, EyeOff, Maximize2, Minimize2 } from 'lucide-react';
import { lazy, Suspense, useEffect, useState } from 'react';
import { LoosePageSchema } from '../../protocol/talk.ts';
import { useKept } from '../frame/kept.ts';
import { late } from '../frame/late.ts';
import { ask } from '../live/ask.ts';
import { Button } from '../parts/button.tsx';
import { Notice } from '../parts/notice.tsx';
import { t } from '../words/words.ts';
import { useChatPlace } from './chat-place.tsx';
import './shown-page.css';

const PageFrame = lazy(async () => ({ default: (await late(() => import('../surfaces/page.tsx'))).PageFrame }));

/** Whether a block of code is a page or a drawing one can look at, and the page it is then. Null: it is only code. */
export function pageOf(text: string, language: string): string | null {
  if (language === 'svg' || ((language === 'xml' || language === 'html') && /^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[^]*?-->\s*)?<svg\b/i.test(text))) {
    return /<\/svg>\s*$/i.test(text) ? `<style>body{margin:0}svg{display:block;width:100%;height:100vh}</style>${text.replace(/^\s*<\?xml[^>]*>/, '')}` : null;
  }
  return language === 'html' && /<[a-z][^>]*>/i.test(text) ? text : null;
}

const nothing = () => {};

/** A page an agent wrote in its answer: shown when pressed, in the closed frame of the agents' own screens. */
export function ShownPage({ html }: { html: string }) {
  const { chatId, agent } = useChatPlace();
  const name = `${chatId}:${html.length}:${html.slice(-60)}`;
  const [isOpen, setOpen] = useKept(`shown:${name}`, false);
  const [isTall, setTall] = useState(false);
  const [address, setAddress] = useState<string | null>(null);
  const [trouble, setTrouble] = useState<string | null>(null);
  useEffect(() => {
    if (!isOpen || address) return;
    let isHere = true;
    setTrouble(null);
    ask(LoosePageSchema, '/api/loose-pages', { method: 'POST', body: { html } }).then((page) => isHere && setAddress(page.address), (error: Error) => isHere && setTrouble(error.message));
    return () => void (isHere = false);
  }, [isOpen, html, address]);
  const now = address ? { version: 1, body: { kind: 'page' as const, address }, data: {}, bindings: [] } : null;
  return (
    <div className="shown-page" data-tall={isTall || undefined}>
      <div>
        <Button icon={isOpen ? EyeOff : Eye} label={t(isOpen ? 'chat.shown.hide' : 'chat.shown.show')} onPress={() => { setOpen(!isOpen); if (isOpen) setAddress(null); }} />
        {isOpen && <Button icon={isTall ? Minimize2 : Maximize2} hint={t(isTall ? 'chat.shown.lower' : 'chat.shown.taller')} onPress={() => setTall(!isTall)} />}
      </div>
      {isOpen && trouble && <Notice level="trouble">{t('chat.shown.failed', { why: trouble })}</Notice>}
      {isOpen && now && <Suspense><PageFrame surfaceId={`shown:${name}`} now={now} isGrowing={false} agent={agent} isOff={false} onTell={nothing} onRun={nothing} /></Suspense>}
    </div>
  );
}
