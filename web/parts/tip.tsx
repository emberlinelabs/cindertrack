import { useEffect, type ReactNode, type SyntheticEvent } from 'react';
import './tip.css';

/** Resting on something for this long asks for its tip; going on to the next one shows that at once. */
const rest = 450;
const goesOn = 300;

// One tip for the whole page: only one can be asked for at a time, and a list of a hundred names costs nothing.
let shown: HTMLElement | undefined;
let of: HTMLElement | undefined;
let timer: ReturnType<typeof setTimeout> | undefined;
let hiddenAt = 0;

function show(target: HTMLElement, text: string | HTMLElement, keys: string | undefined, quick: boolean): void {
  // It went while somebody rested on it.
  if (!target.isConnected) return;
  shown ??= Object.assign(document.createElement('div'), { className: 'tip', popover: 'manual' });
  if (!shown.isConnected) document.body.append(shown);
  hide();
  of = target;
  target.dataset.tipped = '';
  shown.replaceChildren(text, ...(keys ? [Object.assign(document.createElement('span'), { textContent: keys })] : []));
  // What is more than words lies on the ground of a menu, as each style draws it.
  shown.classList.toggle('over', typeof text !== 'string');
  shown.toggleAttribute('data-quick', quick);
  shown.showPopover();
}

export function hide(): void {
  clearTimeout(timer);
  if (!of) return;
  delete of.dataset.tipped;
  of = undefined;
  hiddenAt = Date.now();
  if (shown?.isConnected) shown.hidePopover();
}

/** For what has come to the focus by the keyboard; a line that holds the focus itself asks for the tip of words within it. A menu that closes gives the focus back in the middle of closing, when the browser opens nothing else. */
export function showByKey(target: HTMLElement, text: string | HTMLElement, keys?: string): void {
  clearTimeout(timer);
  timer = setTimeout(() => show(target, text, keys, true));
}

const first = (event: SyntheticEvent) => event.currentTarget.firstElementChild as HTMLElement | null;

/** Says in a few words what stands around it does not say: the name of a drawing, a name that was cut. Never the only place for something. */
export function Tip({ text, keys, children }: { /** Or what is drawn in the place of words. */ text: string | HTMLElement; /** The key that does the same, as it stands on this keyboard. */ keys?: string | undefined; children: ReactNode }) {
  // What it was for is gone, and nobody will leave that.
  useEffect(() => () => { if (of && !of.isConnected) hide(); }, []);
  return (
    <span
      className="tip-of"
      onPointerEnter={(event) => {
        const target = first(event);
        if (event.pointerType === 'touch' || !target || !text) return;
        const quick = Date.now() - hiddenAt < goesOn;
        // One within another: the inner one speaks.
        clearTimeout(timer);
        timer = setTimeout(() => show(target, text, keys, quick), quick ? 0 : rest);
      }}
      onPointerLeave={hide}
      onPointerDown={hide}
      onFocus={(event) => {
        const target = first(event);
        if (target?.matches(':focus-visible') && text) showByKey(target, text, keys);
      }}
      onBlur={hide}
      onKeyDown={hide}
    >
      {children}
    </span>
  );
}
