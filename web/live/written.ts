/** The names under which this browser keeps what a person has written: messages without an answer, drafts, half answers, remarks on a change, words for a commit, questions beside a chat. */
const written = ['unanswered', 'draft', 'changing', 'remarks', 'commit', 'rewrite', 'unsent', 'aside'].map((name) => `cindertrack.${name}.`);

/** The next person at this browser must neither see it nor send it. */
export function forgetWritten(): void {
  try {
    for (const name of Object.keys(localStorage)) if (written.some((one) => name.startsWith(one))) localStorage.removeItem(name);
    // It belongs to this window, and all of it to who was here.
    sessionStorage.clear();
  } catch {
    // Forbidden: then nothing was kept.
  }
}
