import type { Doing } from '../../protocol/events.ts';
import { lowerFirst, t } from '../words/words.ts';

const names = [
  'goal_open', 'goal_prove', 'goal_ask', 'goal_ready', 'helper_start', 'helper_wait', 'surface_put', 'surface_data', 'surface_wait',
  'page_open', 'page_look', 'page_press', 'page_type', 'phone_open', 'phone_look', 'schedule', 'chat_list', 'chat_read', 'chat_wait', 'chat_write', 'chat_change', 'chat_propose',
  'terminal_run', 'terminal_read', 'terminal_end', 'helper_look', 'page_key', 'page_file', 'page_wait', 'phone_touch', 'phone_type', 'page_windows', 'phone_devices', 'screen_show', 'screen_propose',
] as const;
export type OwnTool = (typeof names)[number];

/** Nothing else is carried out along with it. What stands in quotes is words, but double ones with a "$" or "`" may run something, and "2>&1" only says where to print. */
const isAlone = (command: string): boolean => !/[;&|<>\n`]|\$\(/.test(command.trim().replace(/'[^']*'|"(?:\\.|[^"$`\\])*"|\\\n|2>&1/g, ''));

/** Which of our own tools an act is: agents put our name before that of the tool, each in its way, or call it as a command. */
export function ownTool(kind: Doing['kind'], text: string): OwnTool | null {
  const [, group, act] = (kind === 'run' && isAlone(text) && text.match(/^\s*cindertrack (goal|helper|surface|page|phone|chat|terminal|screen) ([a-z]+)\b/)) || [];
  const name = group ? `${group}_${act}` : kind === 'other' ? text.match(/(?:^|cindertrack(?:__|\W+|_))([a-z]+(?:_[a-z]+)?)$/)?.[1] : undefined;
  return names.find((one) => one === name) ?? null;
}

/** "waiting for helpers", for a line of the app; null: it is none of our tools. */
export function ownDoing({ kind, text }: Doing): string | null {
  const tool = ownTool(kind, text);
  return tool && lowerFirst(t(`act.own.${tool}.doing`));
}
