import { beforeEach, expect, test } from 'vitest';
import { faces, familyOf, onWorn, tryOn, wear } from '../look.ts';
import { fetchShape } from '../shape.ts';

const root = document.documentElement;
const first = { layout: 'inline', look: 'computer', palette: 'cinder', size: 'normal', talk: { size: 'normal', space: 'normal', width: 'normal' }, fonts: { app: '', talk: '', code: '' } } as const;

beforeEach(() => wear(first));

test('the root says layout, colour, size and fonts, and nothing for what is ours', () => {
  expect(['data-layout', 'data-look', 'data-size', 'style'].map((name) => root.getAttribute(name))).toEqual(['inline', null, null, null]);
  wear({ layout: 'beside', look: 'night', size: 'large', fonts: { app: 'hanken-grotesk', code: 'system-mono' } });
  wear({ fonts: { talk: 'Georgia' } });
  expect([root.dataset.layout, root.dataset.look, root.dataset.size]).toEqual(['beside', 'night', 'large']);
  wear({ talk: { size: 'small', space: 'normal', width: 'wide' } });
  expect([root.dataset.talkSize, root.dataset.talkSpace, root.dataset.talkWidth]).toEqual(['small', undefined, 'wide']);
  expect(root.getAttribute('style')).toBe('--own-app: "Hanken Grotesk",; --own-talk: "Georgia",; --fit-talk: 0.5; --own-code: ui-monospace, Menlo, Consolas, monospace,; --fit-code: ch-width 0.6');
});

test('while somebody types, new settings leave the height of the keyboard where it is', () => {
  root.style.setProperty('--keyboard', '336px');
  wear({ look: 'night' });
  expect(root.style.getPropertyValue('--keyboard')).toBe('336px');
  wear({ fonts: { talk: 'Georgia' } });
  expect([root.style.getPropertyValue('--keyboard'), root.style.getPropertyValue('--own-talk')]).toEqual(['336px', '"Georgia",']);
  expect(localStorage.getItem('cindertrack.root')).not.toContain('--keyboard');
  root.removeAttribute('style');
});

test('a palette is a name on the root; ours needs none', () => {
  expect(root.dataset.palette).toBeUndefined();
  wear({ palette: 'jade' });
  expect(root.dataset.palette).toBe('jade');
  wear({ palette: 'cinder' });
  expect(root.dataset.palette).toBeUndefined();
});

test('a palette that is tried on is seen and told, and the next opening knows nothing of it', () => {
  wear({ palette: 'jade' });
  const kept = localStorage.getItem('cindertrack.root');
  let told = 0;
  const off = onWorn(() => { told += 1; });
  tryOn({ palette: 'slate' });
  expect([root.dataset.palette, told, localStorage.getItem('cindertrack.root')]).toEqual(['slate', 1, kept]);
  tryOn({ palette: 'cinder' });
  expect(root.dataset.palette).toBeUndefined();
  tryOn();
  expect([root.dataset.palette, told]).toEqual(['jade', 3]);
  off();
});

test('the next opening finds the same before anything is drawn', async () => {
  wear({ layout: 'beside', look: 'day', fonts: { app: 'system' } });
  const [layout, style] = [root.dataset.layout, root.getAttribute('style')];
  for (const name of ['data-layout', 'data-look', 'style']) root.removeAttribute(name);
  // @ts-expect-error A plain script of the page, without types.
  await import('../../public/first.js');
  expect([root.dataset.layout, root.dataset.look, root.getAttribute('style')]).toEqual([layout, 'day', style]);
});

test('a palette or a shape that is not ours is fetched, and for ours there is nothing to wait for', async () => {
  expect([fetchShape('cinder', 'cinder'), fetchShape(undefined, undefined)]).toEqual([undefined, undefined]);
  await Promise.all([fetchShape(undefined, 'jade'), fetchShape('affect', 'cinder')].map((coming) => { expect(coming).toBeInstanceOf(Promise); return coming; }));
});

test('a name a person typed cannot leave its quotes', () => {
  expect(familyOf('Iosevka Term')).toBe('"Iosevka Term"');
  expect(familyOf(`x"; } body { display: none } \\'`)).toBe('"x  body  display: none"');
  wear({ fonts: { code: '"\\;{}' } });
  expect(root.getAttribute('style')).toBeNull();
});

test('every place has faces, and each its name', () => {
  for (const place of ['app', 'talk', 'code'] as const) expect(faces.filter((face) => face.for.includes(place)).map(({ name }) => name).every(Boolean)).toBe(true);
});
