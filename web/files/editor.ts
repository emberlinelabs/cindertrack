import { defaultKeymap, history, historyKeymap, isolateHistory } from '@codemirror/commands';
import { bracketMatching, codeFolding, foldGutter, foldKeymap, indentOnInput, LanguageDescription, syntaxHighlighting } from '@codemirror/language';
import { languages } from '@codemirror/language-data';
import { highlightSelectionMatches, search, searchKeymap } from '@codemirror/search';
import { Annotation, Compartment, EditorSelection, EditorState, Transaction, type Extension } from '@codemirror/state';
import { drawSelection, EditorView, highlightActiveLine, highlightSpecialChars, keymap, lineNumbers } from '@codemirror/view';
import { classHighlighter } from '@lezer/highlight';

export type Editor = ReturnType<typeof createEditor>;

const mostColoured = 300_000;
const longestColoured = 10_000;

const fromDisk = Annotation.define<boolean>();

/** A press on a number takes its line, with Shift all up to it. */
function pickLine(view: EditorView, { from, to }: { from: number; to: number }, event: Event): boolean {
  const { anchor, head } = view.state.selection.main;
  const isOn = (event as MouseEvent).shiftKey;
  const end = Math.min(to + 1, view.state.doc.length);
  view.dispatch({ selection: isOn ? EditorSelection.range(Math.min(anchor, head, from), Math.max(anchor, head, end)) : EditorSelection.range(from, end) });
  view.focus();
  event.preventDefault();
  return true;
}

/** `mixed`: some lines end one way and some the other, so each keeps its own. */
type Ends = '\n' | '\r\n' | 'mixed';
function endsOf(text: string): Ends {
  if (!text.includes('\r')) return '\n';
  return /\r(?!\n)|(?<!\r)\n/.test(text) ? 'mixed' : '\r\n';
}

/**
 * CodeMirror without a look: its parts have classes (`tok-…` for colours) and `look` brings the rest. `dom` can be taken off the page and
 * put back; its text, its undo steps and its selection stay, and `shown` brings the place back.
 */
export function createEditor(parts: { path: string; text: string; readOnly?: boolean; wrap?: boolean; look?: Extension; /** Of a part of a file: the number of its first line. */ firstLine?: number; changed(): void }) {
  const { path, readOnly = false, wrap = false, look = [], firstLine = 1, changed } = parts;
  let ends = endsOf(parts.text);
  let place: ReturnType<EditorView['scrollSnapshot']> | null = null;
  const [separator, writing, wrapping, language] = [new Compartment(), new Compartment(), new Compartment(), new Compartment()];

  // Only for mixed ends: then "\r" stays in the text as a sign of its own. Otherwise pasted lines would not become lines.
  const separatorFor = (one: Ends) => (one === 'mixed' ? EditorState.lineSeparator.of('\n') : []);
  // Without the keyboard of a phone coming up, but in reach of the Tab key.
  const writingFor = (isReadOnly: boolean) => (isReadOnly ? [EditorState.readOnly.of(true), EditorView.editable.of(false), EditorView.contentAttributes.of({ tabindex: '0' })] : []);
  const wrappingFor = (isOn: boolean) => (isOn ? EditorView.lineWrapping : []);

  const view = new EditorView({
    state: EditorState.create({
      doc: parts.text,
      extensions: [
        separator.of(separatorFor(ends)),
        writing.of(writingFor(readOnly)),
        wrapping.of(wrappingFor(wrap)),
        language.of([]),
        lineNumbers({ formatNumber: (number) => String(number + firstLine - 1), domEventHandlers: { mousedown: pickLine } }),
        codeFolding(),
        foldGutter(),
        history(),
        drawSelection(),
        highlightSpecialChars(),
        highlightActiveLine(),
        highlightSelectionMatches(),
        indentOnInput(),
        bracketMatching(),
        search({ top: true }),
        syntaxHighlighting(classHighlighter),
        keymap.of([...searchKeymap, ...historyKeymap, ...foldKeymap, ...defaultKeymap]),
        EditorView.contentAttributes.of({ 'aria-label': path }),
        EditorView.updateListener.of((update) => {
          if (update.docChanged && !update.transactions.some((one) => one.annotation(fromDisk))) changed();
        }),
        look,
      ],
    }),
  });

  async function colour(): Promise<boolean> {
    const { doc } = view.state;
    if (doc.length > mostColoured) return false;
    for (const line of doc.iterLines()) if (line.length > longestColoured) return false;
    const found = LanguageDescription.matchFilename(languages, path.split('/').at(-1)!);
    // Without colours it can still be read.
    const support = await found?.load().catch(() => null);
    if (support) view.dispatch({ effects: language.reconfigure(support) });
    return support !== null && support !== undefined;
  }

  return {
    dom: view.dom,
    view,
    /** Settles when colours are there, or will not come. */
    coloured: colour(),
    /** With the line ends it had. */
    text(): string {
      const text = view.state.doc.toString();
      return ends === '\r\n' ? text.replaceAll('\n', '\r\n') : text;
    },
    /** What stands on the disk now. The place being read stays, and it is no step to be undone. `isStep`: the person took it, and can undo that. */
    take(text: string, isStep = false): void {
      ends = endsOf(text);
      const next = ends === '\r\n' ? text.replaceAll('\r\n', '\n') : text;
      const now = view.state.doc.toString();
      const most = Math.min(now.length, next.length);
      let from = 0;
      while (from < most && now[from] === next[from]) from++;
      let same = 0;
      while (same < most - from && now[now.length - 1 - same] === next[next.length - 1 - same]) same++;
      view.dispatch({ effects: separator.reconfigure(separatorFor(ends)) });
      view.dispatch({
        changes: { from, to: now.length - same, insert: view.state.toText(next.slice(from, next.length - same)) },
        annotations: isStep ? isolateHistory.of('full') : [fromDisk.of(true), Transaction.addToHistory.of(false)],
      });
    },
    /** Beyond the end: the last one. */
    goTo(line: number, column = 1): void {
      const { doc } = view.state;
      const { from, to } = doc.line(Math.max(1, Math.min(line - firstLine + 1, doc.lines)));
      const at = Math.min(from + Math.max(1, column) - 1, to);
      view.dispatch({ selection: EditorSelection.cursor(at), effects: EditorView.scrollIntoView(at, { y: 'center' }) });
    },
    /** The whole lines the selection touches, for a quote; null when nothing is selected. */
    selected(): { from: number; to: number; text: string } | null {
      const { doc, selection } = view.state;
      const { from, to, empty } = selection.main;
      if (empty) return null;
      const first = doc.lineAt(from);
      const end = doc.lineAt(to);
      // Up to the beginning of a line: that line is not meant.
      const last = to === end.from ? doc.line(end.number - 1) : end;
      return { from: first.number + firstLine - 1, to: last.number + firstLine - 1, text: doc.sliceString(first.from, last.to) };
    },
    setReadOnly: (isOn: boolean) => view.dispatch({ effects: writing.reconfigure(writingFor(isOn)) }),
    setWrap: (isOn: boolean) => view.dispatch({ effects: wrapping.reconfigure(wrappingFor(isOn)) }),
    /** Before `dom` is taken off the page. */
    hidden(): void {
      place = view.scrollSnapshot();
    },
    /** After it was put back: a page forgets how far something was scrolled. */
    shown(): void {
      if (place) view.dispatch({ effects: place });
      place = null;
    },
    end: () => view.destroy(),
  };
}
