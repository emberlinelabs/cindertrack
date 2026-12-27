import { useEffect, useRef, useState } from 'react';
import { onWorn } from '../frame/look.ts';
import { Button } from '../parts/button.tsx';
import { hexOf } from '../parts/colours.ts';
import '../parts/goes-on.css';
import { t } from '../words/words.ts';
import { useChatPlace } from './chat-place.tsx';
import { CodeBlock } from './code.tsx';
import { diagramColours, drawDiagram } from './diagrams.ts';
import './diagram.css';

/** A Mermaid diagram as a picture, with its source a press away; the source itself until it is drawn, and when it cannot be. */
export function Diagram({ text }: { text: string }) {
  const { openPicture } = useChatPlace();
  const box = useRef<HTMLDivElement>(null);
  const [drawn, setDrawn] = useState<{ src: string | null; why: string } | null>(null);
  const [isSource, setSource] = useState(false);
  useEffect(() => {
    let isHere = true;
    const draw = () => void drawDiagram(text, hexOf(diagramColours, box.current!), box.current!.clientWidth).then((src) => isHere && setDrawn({ src, why: '' }), (error: Error) => isHere && setDrawn({ src: null, why: error.message }));
    draw();
    // A picture does not hear of another look.
    const ofComputer = matchMedia('(prefers-color-scheme: dark)');
    const off = onWorn(draw);
    ofComputer.addEventListener('change', draw);
    return () => {
      isHere = false;
      off();
      ofComputer.removeEventListener('change', draw);
    };
  }, [text]);
  const src = drawn?.src;
  return (
    <div className="diagram" ref={box}>
      {src && !isSource ? (
        <div className="drawn goes-on"><button type="button" aria-label={t('chat.diagram.open')} onClick={() => openPicture([{ src, name: t('chat.diagram.name') }], 0)}>
          <img src={src} alt={t('chat.diagram.name')} onError={() => setDrawn({ src: null, why: '' })} />
        </button></div>
      ) : <CodeBlock text={text} language="mermaid" />}
      {src && <Button kind="bare" label={t(isSource ? 'chat.diagram.see' : 'chat.diagram.source')} onPress={() => setSource(!isSource)} />}
      {drawn && !src && <p title={drawn.why}>{t('chat.diagram.failed')}</p>}
    </div>
  );
}
