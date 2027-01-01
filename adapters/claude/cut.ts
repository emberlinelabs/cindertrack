import fs from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';

import { isFields, type Fields } from './acts.ts';
import { trouble } from './asks.ts';
import { opening } from './early-note.ts';

/** What stands for all that was folded: Claude's own summary, or the note that took its place. */
export const isSummary = ({ isCompactSummary, rowSource, message }: Fields): boolean =>
  isCompactSummary === true || (rowSource === 'hook' && isFields(message) && typeof message.content === 'string' && message.content.startsWith(opening));
/** Behind a note the lines that were kept are written once more. */
export const isCopy = ({ copyOf }: Fields): boolean => typeof copyOf === 'string';

/** What one line of a saved chat says about the item: the id of the line after which Claude is to go on, or nothing. `hanging`: lines of the program's own that hang on the item. */
function cutsAt(line: Fields, itemId: string, seen: { blocks: number; hanging: Set<string> }): string | undefined {
  const { type, uuid, message } = line;
  if (typeof uuid !== 'string' || line.isSidechain === true) return undefined;
  // What was folded lives on in its summary. It hangs on the mark, or where Claude folded by itself on lines of the program between the two.
  const hangs = line.parentUuid === itemId || seen.hanging.has(String(line.parentUuid));
  if (isSummary(line)) return hangs ? uuid : undefined;
  if (type === 'attachment' && hangs) seen.hanging.add(uuid);
  const content = isFields(message) && Array.isArray(message.content) ? message.content.filter(isFields) : [];
  if (type === 'user') {
    // A question has the id of its call before its own.
    const callId = itemId.split('/')[0];
    return content.some((block) => block.type === 'tool_result' && block.tool_use_id === callId) ? uuid : undefined;
  }
  if (type === 'system') return uuid === itemId && line.subtype !== 'compact_boundary' ? uuid : undefined;
  if (type !== 'assistant' || !isFields(message)) return undefined;
  const isSpeech = content.length === 1 && (content[0]!.type === 'text' || content[0]!.type === 'thinking');
  if (uuid === itemId) return isSpeech ? uuid : undefined;
  const [reply, index] = itemId.split('/');
  // One reply is saved block by block, in the order it was written.
  return message.id === reply && Number(index) === seen.blocks++ && isSpeech ? uuid : undefined;
}

export interface Cut {
  uuid: string;
  /** The chat was folded after this place. Claude finds it again only for a branch, not for the chat itself. */
  isFolded: boolean;
}

/** Finds the place in the saved chat that belongs to a row of ours. It is refused rather than guessed: a wrong cut would stay unseen. */
export async function findCut(environment: NodeJS.ProcessEnv, session: string, itemId: string): Promise<Cut> {
  const projects = path.join(environment.CLAUDE_CONFIG_DIR ?? path.join(environment.HOME ?? environment.USERPROFILE ?? '', '.claude'), 'projects');
  const folders = /^[\w-]+$/.test(session) && fs.existsSync(projects) ? fs.readdirSync(projects) : [];
  const file = folders.map((folder) => path.join(projects, folder, `${session}.jsonl`)).find((one) => fs.existsSync(one));
  if (file) {
    const seen = { blocks: 0, hanging: new Set<string>() };
    let cut: Cut | undefined;
    /** The place is a note, and the lines it kept still follow. */
    let isAtNote = false;
    const input = fs.createReadStream(file, 'utf8');
    try {
      for await (const text of createInterface({ input, crlfDelay: Infinity })) {
        const line = parsed(text);
        if (!isFields(line)) continue;
        if (cut && isAtNote && isCopy(line)) {
          cut.uuid = String(line.uuid);
          continue;
        }
        if (line.type !== 'attachment') isAtNote = false;
        const uuid = cut ? undefined : cutsAt(line, itemId, seen);
        if (uuid) {
          cut = { uuid, isFolded: false };
          isAtNote = isSummary(line);
        } else if (cut && line.subtype === 'compact_boundary') cut.isFolded = true;
      }
      if (cut) return cut;
    } finally {
      input.destroy();
    }
  }
  throw trouble('cannot-cut', 'Claude cannot go on from this place of the chat');
}

function parsed(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    // The last line may be cut off after a crash.
    return undefined;
  }
}
