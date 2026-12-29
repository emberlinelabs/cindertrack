// What the answer of one of our tools says that it made. The core writes these sentences for an agent, and a chat is shown with what they name: so the
// tests of the core read them with this, or a link would be gone once somebody says it otherwise. `ct` reads them in `tui/src/turns.rs`.

/** As `core/shells/for-agents.ts` names a terminal. */
export function terminalIn(text: string): { id: string; name: string } | null {
  const [, name, id] = /[Tt]erminal "([^\n]*?)" \(([a-z0-9]{12})\)/.exec(text) ?? [];
  return name === undefined || id === undefined ? null : { id, name };
}
/** The helper that was begun, as `core/crew/` names it; also one that waits for the person's yes. */
export const helperIn = (text: string): string | null => /^"[^"\n]*" \(([a-z0-9]{12})\)/.exec(text)?.[1] ?? null;
/** The name of one that waits for that yes. */
export const unbegunIn = (text: string): string | null => /^"([^"\n]*)" \([a-z0-9]{12}\) has not begun/.exec(text)?.[1] ?? null;
/** The screen of an agent, as `core/surfaces/` answers, also where the quotes are themselves quoted. */
export const surfaceIn = (text: string): string | null => /"surface\\?":\s*\\?"([a-z0-9]{12})/.exec(text)?.[1] ?? null;
