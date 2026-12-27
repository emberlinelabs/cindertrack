import type { Ask, Attachment } from '../../protocol/events.ts';
import type { GoalLine } from '../../protocol/goals.ts';

export interface Picture extends Attachment {
  caption?: string;
  /** It stands with this option, not only before all of them. */
  option?: { questionId: string; optionId: string };
}

export interface SeeFirst {
  /** All of them, each once. */
  pictures: Picture[];
  /** Opened by itself, large, before the choices. Empty: nothing opens. */
  opens: Picture[];
  /** Named with their path, and the question says that something is missing. */
  missing: Picture[];
}

/** One the core could not find has no path: then its name is what the agent wrote. */
export const whereOf = ({ path, name }: Picture): string => path || name;

/** What a person has to see before an open question. `broken`: the paths the page tried to show and could not. */
export function seeFirst(ask: Ask | NonNullable<GoalLine['question']>, seen: ReadonlySet<string>, broken: ReadonlySet<string> = new Set()): SeeFirst {
  const byPath = new Map<string, Picture>();
  for (const picture of ('pictures' in ask && ask.pictures) || []) byPath.set(whereOf(picture), { ...byPath.get(whereOf(picture)), ...picture });
  for (const { id: questionId, options } of 'questions' in ask ? ask.questions : []) {
    for (const { id: optionId, label, picture } of options) {
      // Of two options with the same picture it stands with the first, whose words are under it.
      if (picture) byPath.set(whereOf(picture), { ...picture, caption: label, option: { questionId, optionId }, ...byPath.get(whereOf(picture)) });
    }
  }
  const pictures = [...byPath.values()];
  const canShow = ({ path, mime, bytes }: Picture) => mime.startsWith('image/') && bytes > 0 && !broken.has(path);
  return {
    pictures,
    opens: pictures.filter((picture) => canShow(picture) && !seen.has(picture.path)),
    missing: pictures.filter((picture) => !canShow(picture)),
  };
}

const storedAs = (question: string) => `cindertrack.seen.${question}`;

/** The paths seen here. `question` names it among all: `<chat>/<ask>`, or `<goal>/<round>`. */
export function seenPictures(question: string): Set<string> {
  try {
    return new Set(JSON.parse(sessionStorage.getItem(storedAs(question)) ?? '[]'));
  } catch {
    return new Set();
  }
}

export function sawPictures(question: string, paths: string[]): void {
  try {
    sessionStorage.setItem(storedAs(question), JSON.stringify([...new Set([...seenPictures(question), ...paths])]));
  } catch {
    // Then they open once more after a reload.
  }
}
