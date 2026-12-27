import { useState } from 'react';
import { Choice } from '../parts/choice.tsx';
import { t } from '../words/words.ts';
import { useGround } from './ground.ts';
import './compare.css';

interface Item {
  url: string;
  label: string;
  /** Its file is not there: this is its name. */
  missing?: string;
}

/** Pictures side by side, or, of two, one over the other with a line one drags. */
export function Compare({ items }: { items: Item[] }) {
  const { openPicture } = useGround();
  const isPair = items.length === 2 && items.every(({ missing }) => missing === undefined);
  const [how, setHow] = useState<'slide' | 'beside'>('slide');
  const [at, setAt] = useState(50);
  const nameOf = ({ label }: Item, index: number) => label || (isPair ? t(index === 0 ? 'surface.before' : 'surface.after') : String(index + 1));
  const choose = isPair && <Choice name={t('surface.values')} value={how} onChange={setHow} options={[{ value: 'slide', label: t('surface.slide') }, { value: 'beside', label: t('surface.sideBySide') }]} />;
  if (isPair && how === 'slide') {
    const [one, other] = items as [Item, Item];
    return (
      <div className="surface-compare">
        {choose}
        {/* Before is on the left in every language: the line follows the finger. */}
        <div className="over-each" dir="ltr" style={{ '--at': `${at}%` } as object}>
          <img src={other.url} alt={nameOf(other, 1)} draggable={false} />
          <img src={one.url} alt={nameOf(one, 0)} draggable={false} data-first />
          <i aria-hidden />
          <input type="range" min={0} max={100} step={1} value={at} aria-label={t('surface.compareAt')} aria-valuetext={`${nameOf(one, 0)} ${at}%, ${nameOf(other, 1)} ${100 - at}%`} onChange={({ target }) => setAt(Number(target.value))} />
        </div>
        <p dir="ltr"><bdi>{nameOf(one, 0)}</bdi><bdi>{nameOf(other, 1)}</bdi></p>
      </div>
    );
  }
  return (
    <div className="surface-compare">
      {choose}
      <div className="beside-each">
        {items.map((item, index) => (
          <figure key={index}>
            {item.missing !== undefined ? <p className="surface-missing">{t('surface.missingPicture', { path: item.missing })}</p> : (
              <button type="button" aria-label={nameOf(item, index)} onClick={() => openPicture(item.url, nameOf(item, index))}><img src={item.url} alt={nameOf(item, index)} loading="lazy" /></button>
            )}
            <figcaption dir="auto">{nameOf(item, index)}</figcaption>
          </figure>
        ))}
      </div>
    </div>
  );
}
