/** Colours of ours as `#rrggbb`, for what cannot read a name or `light-dark()`. `place`: where in the page they are asked for. */
export function hexOf<Name extends string>(names: readonly Name[], place: Element): Record<Name, string> {
  const probe = place.appendChild(document.createElement('i'));
  probe.hidden = true;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 1;
  const pen = canvas.getContext('2d', { willReadFrequently: true });
  const found = {} as Record<Name, string>;
  for (const name of names) {
    probe.style.color = `var(--${name})`;
    if (!pen) {
      found[name] = '';
      continue;
    }
    pen.fillStyle = getComputedStyle(probe).color;
    pen.fillRect(0, 0, 1, 1);
    found[name] = `#${[...pen.getImageData(0, 0, 1, 1).data.subarray(0, 3)].map((part) => part.toString(16).padStart(2, '0')).join('')}`;
  }
  probe.remove();
  return found;
}
