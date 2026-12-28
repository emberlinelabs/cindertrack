/** What any agent whose own program runs in the terminal beside its chat may have to say of that (`Abilities.sharesTerminal`). */
const trouble = (code: string, text: string) => Object.assign(new Error(text), { code });

export const endedEarly = (label: string) => trouble('agent-gone', `${label} ended in its terminal before it was ready.`);
export const tooOld = (label: string) => trouble('too-old', `This ${label} is too old to share its terminal with a chat. Update it.`);
/** The core begins the program anew before the next message, with what was chosen. */
export const atWork = (label: string) => trouble('later', `${label} is at work in its terminal`);
export const wouldClose = (label: string) => trouble('not-taken', `This word would close ${label} in its terminal. Close the terminal instead.`);
export const didNotStop = (label: string) => `${label} did not stop in its terminal. Stop it there, or close the terminal.`;
