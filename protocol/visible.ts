// What a person agrees to is shown with every sign it has: one that is not seen, or turns the direction, may be the one that makes something else of it.
// `ct` keeps to the same rule (`tui/src/clean.rs`), by the examples in `tui/tests/examples.json`.

/** Control signs, and signs without a picture or with one that hides others. */
const unseen = String.raw`[\0-\x08\x0b-\x1f\x7f-\x9f\u00ad\u034f\u061c\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b\u200e\u200f\u2028-\u202e\u2060-\u206f\u2800\u3164\ufeff\uffa0\ufff9-\ufffb\u{e0000}-\u{e007f}]`;
/** What joins letters, or chooses between two pictures of one, belongs to emoji and to many scripts. After a Latin letter it only hides; a digit may be a key of its own (1️⃣). */
const joins = String.raw`(?<=^|[\0-\u024f])[\u200c\u200d\ufe00-\ufe0f\u{e0100}-\u{e01ef}](?!\u20e3)`;
const hidden = new RegExp(`${unseen}|${joins}`, 'gu');

/** The same text with each hidden sign written out. Lines and tabs stay, but for a name (`isOneLine`), where there may be none. For the eye only: what is copied or run is the text itself. */
export function visible(text: string, isOneLine = false): string {
  const shown = (isOneLine ? text : text.replace(/\r\n/g, '\n').replace(/\r$/, '')).replace(hidden, (sign) => {
    const code = sign.codePointAt(0)!;
    if (code < 0x20) return String.fromCharCode(0x2400 + code);
    return code === 0x7f ? '␡' : `⟨${code.toString(16).toUpperCase().padStart(4, '0')}⟩`;
  });
  return isOneLine ? shown.replace(/[\n\t]/g, (sign) => String.fromCharCode(0x2400 + sign.charCodeAt(0))) : shown;
}
