import { EditorState, RangeSetBuilder, StateEffect, StateField, type Extension } from '@codemirror/state';
import { Decoration, EditorView, type DecorationSet } from '@codemirror/view';
import { t } from '../words/words.ts';

/** CodeMirror brings a look of its own that stands in no layer, so only a theme of its own kind can take its place. */
const theme = EditorView.theme({
  '&': { height: '100%', backgroundColor: 'transparent', color: 'var(--ink)' },
  // As the person has chosen it under "Appearance" (`frame/look.ts`). CodeMirror insists on how a gutter is shown.
  ':root[data-code-lines="off"] & .cm-lineNumbers': { display: 'none !important' },
  '&.cm-focused': { outline: 'none' },
  '.cm-scroller': { font: 'inherit', overscrollBehavior: 'contain' },
  '.cm-content': { paddingBlock: 'var(--space-8)', caretColor: 'var(--fire-text)' },
  '.cm-line': { paddingInline: 'var(--space-12) var(--space-16)' },
  // CodeMirror's own line is always on the left. It goes first, for where one reads from there ours takes its place.
  '&.cm-focused .cm-cursor, .cm-cursor': { borderLeftWidth: '0', borderInlineStart: '1.5px solid var(--fire-text)' },
  '.cm-gutters': { backgroundColor: 'var(--panel)', color: 'var(--faint)', border: '0' },
  '.cm-lineNumbers .cm-gutterElement': { minWidth: '44px', paddingInline: 'var(--space-8) var(--space-2)', cursor: 'default' },
  '.cm-foldGutter': { width: '12px' },
  '.cm-foldGutter .cm-gutterElement': { opacity: '0', cursor: 'pointer' },
  '&:hover .cm-foldGutter .cm-gutterElement, .cm-foldGutter .cm-gutterElement:has([title^="Unfold"])': { opacity: '1' },
  '.cm-foldPlaceholder': { backgroundColor: 'var(--lift)', color: 'var(--soft)', border: '0' },
  '.cm-activeLine, .cm-activeLineGutter': { backgroundColor: 'var(--raised)' },
  '.cm-activeLineGutter': { color: 'var(--ink)' },
  '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground': { backgroundColor: 'var(--cord)' },
  '.cm-selectionMatch': { backgroundColor: 'var(--lift)' },
  '&.cm-focused .cm-matchingBracket, .cm-matchingBracket': { backgroundColor: 'var(--lift)', outline: '1px solid var(--edge)' },
  '.cm-panels': { backgroundColor: 'var(--panel)', color: 'var(--ink)' },
  '.cm-panels.cm-panels-top': { borderBottom: '1px solid var(--line)' },
  '.cm-searchMatch': { backgroundColor: 'var(--line-strong)' },
  '.cm-searchMatch-selected': { backgroundColor: 'var(--cord)' },
  '.cm-specialChar': { color: 'var(--minus)' },
});

/** Lines that are new or different from the last commit, counted from 1. */
const setChanged = StateEffect.define<readonly number[]>();
const changedLine = Decoration.line({ class: 'changed-line' });
const changed = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(marks, transaction) {
    let next = marks.map(transaction.changes);
    for (const effect of transaction.effects) {
      if (!effect.is(setChanged)) continue;
      const builder = new RangeSetBuilder<Decoration>();
      const { doc } = transaction.state;
      for (const line of effect.value) if (line <= doc.lines) builder.add(doc.line(line).from, doc.line(line).from, changedLine);
      next = builder.finish();
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
export const markChanged = (view: EditorView, lines: readonly number[]): void => view.dispatch({ effects: setChanged.of(lines) });

/** `selected`: something is selected and a hand is off it, or nothing any more. */
export const editorLook = (selected: (view: EditorView) => void): Extension => [
  theme,
  changed,
  EditorState.phrases.of({
    Find: t('file.inFile'), next: t('panel.nextHit'), previous: t('panel.previousHit'), all: t('file.all'), 'match case': t('file.case'), regexp: t('file.regexp'), 'by word': t('file.byWord'),
    Replace: t('file.replaceWith'), replace: t('file.replace'), 'replace all': t('file.replaceAll'), close: t('frame.close'), 'Go to line': t('file.goToLine'), go: t('panel.open'),
  }),
  EditorView.updateListener.of((update) => {
    if (update.selectionSet || update.focusChanged || update.geometryChanged) selected(update.view);
  }),
];
