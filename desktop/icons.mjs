// `npm run icons`: every size of the mark, drawn by Chrome from the two shapes that make it. The results are kept in Git; this runs again only
// when the mark changes.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

const here = import.meta.dirname;
const web = path.join(here, '../web/public');
/** The logo as it was drawn, on a field of 64: the track, and the ember that lies in its gap. `small`: the heavier cut, for sizes under 48 px. */
const track = { large: ['M44.75 19.25H28a12.75 12.75 0 0 0 0 25.5h.01', 6.5], small: ['M48 20H28a12 12 0 0 0 0 24h.01', 8] };
const ember = { large: 'x="35.25" y="41.5" width="17.75" height="6.5" rx="3.25"', small: 'x="36" y="40" width="16" height="8" rx="4"' };
const inks = `<defs>
  <linearGradient id="ground" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22201e"/><stop offset="1" stop-color="#121110"/></linearGradient>
  <linearGradient id="ember"><stop offset="0" stop-color="#ff5a1f"/><stop offset="1" stop-color="#ffc163"/></linearGradient>
  <radialGradient id="glow"><stop offset="0" stop-color="#ff7a2e" stop-opacity=".5"/><stop offset="1" stop-color="#ff7a2e" stop-opacity="0"/></radialGradient>
</defs>`;
const mark = (cut, chalk = '#f3ece4', fire = 'url(#ember)') =>
  `<path d="${track[cut][0]}" fill="none" stroke="${chalk}" stroke-width="${track[cut][1]}" stroke-linecap="round"/><rect ${ember[cut]} fill="${fire}"/>`;
/** On its tile. `edge`: how much of the picture is left free around it, `round`: the corner, `size`: how large the mark stands on the tile, 1 as it was drawn. */
function onGround({ edge = 0, round = 0, size = 1, cut = 'large' }) {
  const side = 64 * (1 - 2 * edge);
  const glow = cut === 'large' ? '<circle cx="44.125" cy="44.75" r="16" fill="url(#glow)"/>' : '';
  const rim = round > 0 ? '<rect x=".5" y=".5" width="63" height="63" rx="' + (64 * round - 0.5) + '" fill="none" stroke="#fff" stroke-opacity=".09"/>' : '';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">${inks}<g transform="translate(${64 * edge} ${64 * edge}) scale(${side / 64})">
    <rect width="64" height="64" rx="${64 * round}" fill="url(#ground)"/>${rim}<g transform="translate(${32 * (1 - size)} ${32 * (1 - size)}) scale(${size})">${glow}${mark(cut)}</g></g></svg>`;
}
const bare = (one) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="11 11 46 42">${mark('small', one, one)}</svg>`;

const pictures = [
  // macOS: 824 of 1024 points, with its corner; the rest stays free, as with the icons beside it.
  [here, 'icons/mac.png', 1024, onGround({ edge: 100 / 1024, round: 0.225, size: 1.1 })],
  [here, 'icons/win.png', 512, onGround({ round: 0.16, size: 1.1 })],
  [here, 'icons/linux.png', 512, onGround({ edge: 0.03, round: 0.219 })],
  // The menu bar colours it itself: only the shape counts.
  [here, 'icons/barTemplate.png', 18, bare('#000')],
  [here, 'icons/barTemplate@2x.png', 36, bare('#000')],
  [here, 'icons/tray.png', 32, onGround({ round: 0.219, cut: 'small' })],
  // The phone cuts the corners itself.
  [web, 'icon-180.png', 180, onGround({})],
  [web, 'icon-192.png', 192, onGround({ round: 0.219 })],
  [web, 'icon-512.png', 512, onGround({ round: 0.219 })],
  // Android may cut away all but a circle of four fifths.
  [web, 'icon-mask-512.png', 512, onGround({ size: 0.86 })],
  // For browsers that take no drawing.
  [web, 'icon-32.png', 32, onGround({ round: 0.219, cut: 'small' })],
];

const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage();
for (const [folder, name, size, svg] of pictures) {
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<style>body{margin:0}svg{display:block;width:${size}px;height:${size}px}</style>${svg}`);
  fs.writeFileSync(path.join(folder, name), await page.screenshot({ omitBackground: true }));
}
await browser.close();
