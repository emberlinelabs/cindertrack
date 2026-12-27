import type { Credits } from '../contract.ts';
import { longestAnswer } from './environment.ts';

const trouble = (code: 'wrong-key' | 'no-answer', text: string) => Object.assign(new Error(text), { code });

export const credits: Credits = {
  answer: longestAnswer,
  // shortcut: room for three files read whole in one step, 25,000 tokens each by Claude's own limit. A step that reads more is not foreseen; count results as they come once that is seen.
  grows: 80_000,
  pages: {
    keys: 'https://platform.claude.com/settings/keys',
    bill: 'https://platform.claude.com/spending/billing',
    about: 'https://support.claude.com/en/articles/17154008-monthly-api-credits-for-max-ultra-and-team-plans',
  },
  async check(key, environment) {
    // A sign-in of claude.ai is no key, and one for a whole organization can do far more than pay.
    if (!/^sk-ant-api[\w-]{8,}$/.test(key)) throw trouble('wrong-key', 'This is no API key of the Claude platform. One begins with "sk-ant-api".');
    const address = new URL('/v1/models?limit=1', environment.ANTHROPIC_BASE_URL || 'https://api.anthropic.com');
    const answer = await fetch(address, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, redirect: 'error', signal: AbortSignal.timeout(20_000) }).catch(() => {
      throw trouble('no-answer', 'The Claude platform cannot be reached now. The key was not kept.');
    });
    await answer.body?.cancel();
    if (answer.status === 401 || answer.status === 403) throw trouble('wrong-key', 'The Claude platform does not take this key.');
    if (!answer.ok) throw trouble('no-answer', `The Claude platform answered ${answer.status}. The key was not kept.`);
  },
};
