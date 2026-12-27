import type { CDPSession } from 'playwright-core';

import type { PagePlace as Place, Thing } from '../../protocol/browser.ts';

/** Runs beside the page, in a world of its own: the page sees nothing of it and cannot change it. */
const world = 'cindertrack';

/** What stands at this point of the window, also within a frame, unless that frame lives in another process: then the frame itself. */
export async function thingAt(cdp: CDPSession, x: number, y: number): Promise<Thing | null> {
  let found: Thing | null = null;
  const { frameTree } = await cdp.send('Page.getFrameTree');
  let frameId = frameTree.frame.id;
  let corner = { x: 0, y: 0 };
  for (;;) {
    const there = await cdp.send('Page.createIsolatedWorld', { frameId, worldName: world }).catch(() => null);
    if (!there) return found;
    const point = [{ value: x - corner.x }, { value: y - corner.y }];
    const { result } = await cdp.send('Runtime.callFunctionOn', { executionContextId: there.executionContextId, functionDeclaration: String(elementAt), arguments: point });
    const { objectId } = result;
    if (!objectId) return found;
    const [{ node }, said, { nodes }] = await Promise.all([
      cdp.send('DOM.describeNode', { objectId }),
      cdp.send('Runtime.callFunctionOn', { objectId, functionDeclaration: String(describe), returnByValue: true }),
      cdp.send('Accessibility.getPartialAXTree', { objectId, fetchRelatives: false }),
    ]);
    const { inner, tag, ...about } = said.result.value as Omit<Thing, 'role' | 'name'> & { inner: { x: number; y: number }; tag: string };
    const role = String(nodes[0]?.role?.value ?? '');
    found = {
      ...about,
      role: /^(|none|generic|Iframe|IframePresentational)$/.test(role) ? tag : role,
      name: String(nodes[0]?.name?.value ?? '').slice(0, 200),
      place: { ...about.place, x: about.place.x + corner.x, y: about.place.y + corner.y },
    };
    if (!node.frameId || !/^I?FRAME$/.test(node.nodeName)) return found;
    frameId = node.frameId;
    corner = { x: corner.x + inner.x, y: corner.y + inner.y };
  }
}

/** The part of a thing that can be seen now, with a little around it; null: none of it. */
export function seenPart({ x, y, width, height }: Place, view: { width: number; height: number }, around = 8): Place | null {
  const left = Math.max(0, x - around);
  const top = Math.max(0, y - around);
  const right = Math.min(view.width, x + width + around);
  const bottom = Math.min(view.height, y + height + around);
  return right - left >= 1 && bottom - top >= 1 ? { x: left, y: top, width: right - left, height: bottom - top } : null;
}

/** For the message to the agent. The page wrote what stands in quotes. */
export function inWords({ role, name, text, selector, place, styles }: Thing, address: string): string {
  const [x, y, width, height] = [place.x, place.y, place.width, place.height].map(Math.round);
  return [
    `I point at this on ${address} (words in quotes are the page's own):`,
    `${role}${name ? ` ${JSON.stringify(name)}` : ''}, selector ${JSON.stringify(selector)}, at ${x}, ${y}, ${width} × ${height}`,
    text && text !== name && `Text: ${JSON.stringify(text)}`,
    `Styles: ${Object.entries(styles).map(([key, value]) => `${key}: ${value}`).join('; ')}`,
  ]
    .filter(Boolean)
    .join('\n');
}

// The two below are sent to the page as text, so each has to stand alone.

function elementAt(x: number, y: number): Element | null {
  const { scale, offsetLeft, offsetTop } = window.visualViewport!;
  const at = [x / scale + offsetLeft, y / scale + offsetTop] as const;
  let found = document.elementFromPoint(...at);
  while (found?.shadowRoot) {
    const deeper = found.shadowRoot.elementFromPoint(...at);
    if (!deeper || deeper === found) break;
    found = deeper;
  }
  return found;
}

function describe(this: HTMLElement) {
  const { scale, offsetLeft, offsetTop } = window.visualViewport!;
  const selectorOf = (element: Element): string => {
    const root = element.getRootNode() as Document | ShadowRoot;
    const isOnly = (selector: string) => root.querySelectorAll(selector).length === 1;
    const steps: string[] = [];
    let short = '';
    for (let one: Element | null = element; one; one = one.parentElement) {
      const tag = CSS.escape(one.localName);
      const testId = one.getAttribute('data-testid');
      const known = one.id ? `#${CSS.escape(one.id)}` : testId ? `[data-testid=${JSON.stringify(testId)}]` : '';
      const twins = [...(one.parentElement?.children ?? [])].filter((other) => other.localName === one!.localName);
      const classes = [...one.classList].slice(0, 2).map((name) => `.${CSS.escape(name)}`).join('');
      if (known && isOnly(known)) steps.unshift(known);
      else if (steps.length === 0 && classes && isOnly(tag + classes)) steps.unshift(tag + classes);
      else steps.unshift(twins.length > 1 ? `${tag}:nth-of-type(${twins.indexOf(one) + 1})` : tag);
      short = steps.join(' > ');
      if (isOnly(short)) break;
    }
    return root instanceof ShadowRoot ? `${selectorOf(root.host)} >>> ${short}` : short;
  };
  const style = getComputedStyle(this);
  const styles: Record<string, string> = {};
  for (const name of [
    'display', 'color', 'background-color', 'font-family', 'font-size', 'font-weight', 'line-height', 'text-align', 'padding', 'margin', 'gap', 'border',
    'border-radius', 'box-shadow', 'opacity', 'position',
  ]) {
    const value = style.getPropertyValue(name);
    const says = value && !/^(none|normal|auto|static|start|1|0px|rgba\(0, 0, 0, 0\))$/.test(value) && !/^0px none/.test(value);
    if (says) styles[name] = value.slice(0, 200);
  }
  const { x, y, width, height } = this.getBoundingClientRect();
  const field = this as unknown as HTMLInputElement;
  const text = this instanceof HTMLInputElement ? (field.type === 'password' ? '' : field.value) : (this.innerText ?? this.textContent ?? '');
  const place = { x: (x - offsetLeft) * scale, y: (y - offsetTop) * scale, width: width * scale, height: height * scale };
  return {
    tag: this.localName,
    text: text.replace(/\s+/g, ' ').trim().slice(0, 500),
    selector: selectorOf(this),
    place,
    styles,
    inner: { x: place.x + this.clientLeft * scale, y: place.y + this.clientTop * scale },
  };
}
