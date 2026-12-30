/** The marks of the agents by adapter id, each a file as its maker gives it. Where each is from: LICENSE beside this file. */
import claude from './claude.svg?no-inline';
import codex from './codex.svg?no-inline';
import codexNight from './codex-night.svg?no-inline';
import pi from './pi.svg?no-inline';
import omp from './omp.svg?no-inline';
import antigravity from './antigravity.svg?no-inline';
import cursor from './cursor.svg?no-inline';
import cursorNight from './cursor-night.svg?no-inline';
import dsh from './dsh.svg?no-inline';
import grok from './grok.svg?no-inline';
import hermes from './hermes.png?no-inline';
import hermesNight from './hermes-night.png?no-inline';
import opencode from './opencode.svg?no-inline';
import opencodeNight from './opencode-night.svg?no-inline';
import gemini from './gemini.png?no-inline';
import qwen from './qwen.svg?no-inline';
import copilot from './copilot.svg?no-inline';
import goose from './goose.svg?no-inline';
import crush from './crush.png?no-inline';
import kilo from './kilo.svg?no-inline';
import kimi from './kimi.png?no-inline';
import droid from './droid.svg?no-inline';
import cline from './cline.svg?no-inline';
import aider from './aider.png?no-inline';
import amp from './amp.svg?no-inline';
import ofContinue from './continue.svg?no-inline';
import continueNight from './continue-night.svg?no-inline';

interface Mark {
  name: string;
  day: string;
  /** The maker's own file for a dark ground. */
  night?: string;
  /** How high the file is drawn in its box, in percent, so that all marks look as large: the files leave more or less room around. */
  fit: number;
  /** One colour, which the maker lets follow the text. */
  tint?: true;
}

export const logos: Record<string, Mark> = {
  claude: { name: 'Claude', day: claude, fit: 94 },
  codex: { name: 'Codex', day: codex, night: codexNight, fit: 188 },
  pi: { name: 'Pi', day: pi, fit: 145 },
  omp: { name: 'OMP', day: omp, fit: 94 },
  antigravity: { name: 'Antigravity', day: antigravity, fit: 112 },
  cursor: { name: 'Cursor', day: cursor, night: cursorNight, fit: 100 },
  dsh: { name: 'DeepSeek', day: dsh, fit: 138 },
  grok: { name: 'Grok', day: grok, fit: 94 },
  hermes: { name: 'Hermes', day: hermes, night: hermesNight, fit: 94 },
  opencode: { name: 'OpenCode', day: opencode, night: opencodeNight, fit: 96 },
  gemini: { name: 'Gemini CLI', day: gemini, fit: 94 },
  qwen: { name: 'Qwen Code', day: qwen, fit: 96 },
  copilot: { name: 'GitHub Copilot', day: copilot, fit: 100, tint: true },
  goose: { name: 'Goose', day: goose, fit: 130 },
  crush: { name: 'Crush', day: crush, fit: 118 },
  kilo: { name: 'Kilo', day: kilo, fit: 94 },
  kimi: { name: 'Kimi Code', day: kimi, fit: 94 },
  droid: { name: 'Droid', day: droid, fit: 112 },
  cline: { name: 'Cline', day: cline, fit: 108, tint: true },
  aider: { name: 'Aider', day: aider, fit: 94 },
  amp: { name: 'Amp', day: amp, fit: 94 },
  continue: { name: 'Continue', day: ofContinue, night: continueNight, fit: 92 },
};
