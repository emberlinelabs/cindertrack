import { type Texts, type Values } from './words.ts';

/**
 * What the core, the agents' adapters and the runner say in English in their code, and a person may come to read: refusals, troubles, notices. An
 * agent or a program with a key gets the same sentence, so it stays English on its way; whoever shows it to a person finds it here again, by its
 * wording, in `protocol/words/en.json`, and says it in their language. `tests/languages.test.ts` fails when a sentence of the code is not there.
 */
export type Said = (text: string) => string;

interface Pattern { key: string; holes: string[]; form: RegExp; weight: number }

/** A full stop at the end is sometimes cut off before a sentence is put into another. */
const bare = (text: string) => text.replace(/\.$/, '');
const quoted = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&');

function patternsOf(texts: Texts, before = ''): Pattern[] {
  return Object.entries(texts).flatMap(([name, text]) => {
    const key = before + name;
    const whole = typeof text === 'string' ? text : text.other;
    if (typeof whole !== 'string') return patternsOf(text as Texts, `${key}.`);
    const parts = bare(whole).split(/\{(\w+)\}/);
    const form = new RegExp(`^${parts.map((part, at) => (at % 2 ? '([^]*?)' : quoted(part))).join('')}\\.?$`);
    return { key, holes: parts.filter((_, at) => at % 2), form, weight: parts.filter((_, at) => at % 2 === 0).join('').length };
  });
}

/** Finds the sentence a text was made of, with what stands in its holes; null: it is none of these. */
export function finderIn(english: Texts): (text: string) => { key: string; values: Record<string, string> } | null {
  // The one with the most words of its own first: "{why}. Nothing was sent." would take many others.
  const patterns = patternsOf(english).sort((a, b) => b.weight - a.weight);
  return (text) => {
    for (const { key, holes, form } of patterns) {
      const found = form.exec(text);
      if (found) return { key, values: Object.fromEntries(holes.map((name, at) => [name, found[at + 1]!])) };
    }
    return null;
  };
}

/** `say`: the reader of the person's language for the same file. What is not one of our sentences, such as an agent's own words, stays as it is. */
export function saidIn(english: Texts, say: (key: string, values: Values) => string): Said {
  const find = finderIn(english);
  const said: Said = (text) => {
    const found = find(text);
    if (!found && text.includes('\n')) return text.split('\n').map(said).join('\n');
    // What stands in a hole may be a sentence of ours again: the reason within a reason.
    return found ? say(found.key, Object.fromEntries(Object.entries(found.values).map(([name, value]) => [name, said(value)]))) : text;
  };
  return said;
}
