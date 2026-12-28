import { useEffect, useRef, useState } from 'react';
import { PaletteSchema } from '../../protocol/services.ts';
import { tryOn, type Palette } from '../frame/look.ts';
import { fetchShape } from '../frame/shape.ts';
import { t } from '../words/words.ts';
import { Part } from './pieces.tsx';

type Fill = 'low' | 'raised' | 'line' | 'ink' | 'soft' | 'faint' | 'fire' | 'cord' | 'tip' | 'plus' | 'plus-row' | 'minus' | 'minus-row' | 'code-key' | 'code-val' | 'code-num' | 'code-type';
/** Names, not words: they are the same in every language. */
export const names: Record<Palette, string> = {
  cinder: 'CinderTrack', cobalt: 'Cobalt', graphite: 'Graphite', clay: 'Clay', indigo: 'Indigo', slate: 'Slate', jade: 'Jade', sakura: 'Sakura', amber: 'Amber', mauve: 'Mauve', magenta: 'Magenta', sage: 'Sage', pine: 'Pine', carbon: 'Carbon', aurora: 'Aurora', affect: 'Linen', assistant: 'Paper', kokonut: 'Shell', shadcn: 'Pebble', cult: 'Prism', pierre: 'Ink', aion: 'Mist',
};

// Each is drawn in its own colours.
for (const palette of PaletteSchema.options) void fetchShape(null, palette);

/** x, y, width, height, colour, corner. */
type Box = [number, number, number, number, Fill, number?];
const word = (x: number, y: number, width: number, fill: Fill): Box => [x, y, width, 3, fill, 1.5];

/** What a palette is told by: its grounds, its letters, what burns, a line of code, lines that came and went. */
const boxes: Box[] = [
  [0, 0, 46, 100, 'low'], [46, 0, 0.75, 100, 'line'],
  word(8, 10, 20, 'ink'), [4, 19, 38, 15, 'raised', 2.5], word(8, 23, 26, 'ink'), word(8, 28.5, 15, 'faint'), [8, 33.5, 20, 1, 'cord'], [27, 33, 3, 2, 'tip', 1],
  word(8, 42, 22, 'soft'), word(8, 47.5, 13, 'faint'), [8, 52.5, 30, 1, 'cord'], word(8, 61, 25, 'soft'), word(8, 66.5, 17, 'faint'), word(8, 80, 18, 'faint'),
  word(56, 10, 52, 'ink'), word(56, 18, 88, 'soft'), word(56, 25, 66, 'soft'),
  word(56, 36, 14, 'code-key'), word(73, 36, 22, 'code-num'), word(98, 36, 12, 'code-type'), word(113, 36, 18, 'code-val'),
  [50, 43, 106, 8, 'minus-row'], word(56, 45.5, 40, 'minus'), [50, 51, 106, 8, 'plus-row'], word(56, 53.5, 58, 'plus'),
  [54, 68, 98, 24, 'raised', 4], [58, 67.5, 58, 1, 'cord'], [115, 66.7, 4, 2.6, 'tip', 1.3], word(61, 78.5, 34, 'faint'), [128, 75, 18, 10, 'fire', 2.5],
];

/**
 * The palettes as small pictures of the app, each in its own colours. The whole app wears the one that is pointed at, or gone to with
 * the arrows. A click keeps it, and so do Enter and leaving; Esc gives back the one from before.
 */
export function Palettes({ kept, onKeep }: { kept: Palette; onKeep: (palette: Palette) => Promise<void> }) {
  const [tried, setTried] = useState<Palette | null>(null);
  const [pointed, setPointed] = useState<Palette | null>(null);
  const isByArrow = useRef(false);
  const shown = pointed ?? tried ?? kept;

  useEffect(() => tryOn({ palette: shown }), [shown]);
  useEffect(() => () => tryOn(), []);
  const isTrying = shown !== kept;
  useEffect(() => {
    if (!isTrying) return;
    // Before anybody else hears it: Esc would also lead out of the settings.
    const back = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      setTried(null);
      setPointed(null);
    };
    window.addEventListener('keydown', back, true);
    return () => window.removeEventListener('keydown', back, true);
  }, [isTrying]);

  async function keep(palette: Palette): Promise<void> {
    setTried(palette);
    if (palette !== kept) await onKeep(palette);
    setTried(null);
  }
  return (
    <Part name={t('settings.look.palette')}>
      <div
        className="small-pictures" role="radiogroup" aria-label={t('settings.look.palette')}
        onKeyDown={(event) => {
          isByArrow.current = event.key.startsWith('Arrow');
          if (event.key === 'Enter' && tried) void keep(tried);
        }}
        onPointerDown={() => { isByArrow.current = false; }}
        onPointerLeave={() => setPointed(null)}
        onBlur={(event) => { if (tried && !event.currentTarget.contains(event.relatedTarget)) void keep(tried); }}
      >
        {PaletteSchema.options.map((id) => (
          <label key={id} onPointerEnter={(event) => { if (event.pointerType === 'mouse') setPointed(id); }}>
            <input
              type="radio" name="palette" checked={(tried ?? kept) === id}
              onChange={() => { if (isByArrow.current) { setPointed(null); setTried(id); } else void keep(id); }}
            />
            <svg className="small-layout" data-palette={id} viewBox="0 0 160 100" aria-hidden="true">
              {boxes.map(([x, y, width, height, fill, corner = 0], at) => <rect key={at} x={x} y={y} width={width} height={height} rx={corner} data-fill={fill} />)}
            </svg>
            <span>{names[id]}</span>
          </label>
        ))}
      </div>
    </Part>
  );
}
