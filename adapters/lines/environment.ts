import type { Card } from './card.ts';

/** Who sells models, as they stand in the names of keys. */
const providers = [
  'ANTHROPIC', 'CLAUDE', 'OPENAI', 'CODEX', 'AZURE', 'GEMINI', 'GOOGLE', 'VERTEX', 'XAI', 'GROK', 'DEEPSEEK', 'MISTRAL', 'GROQ', 'CEREBRAS', 'COHERE', 'TOGETHER', 'FIREWORKS',
  'OPENROUTER', 'PERPLEXITY', 'MOONSHOT', 'KIMI', 'ZAI', 'Z_AI', 'ZHIPU', 'MINIMAX', 'DASHSCOPE', 'BAILIAN', 'QWEN', 'HUGGINGFACE', 'HF', 'NVIDIA', 'AMP', 'FACTORY', 'KILO', 'CURSOR', 'COPILOT', 'OLLAMA',
  'AWS_BEARER',
];
const isKey = (name: string) => {
  const upper = name.toUpperCase();
  return /(?:KEY|TOKEN|SECRET)(?:_|$)/.test(upper) && providers.some((provider) => upper.startsWith(`${provider}_`) || upper.includes(`_${provider}_`));
};

/** The person's environment without the keys of all providers but those the card names: a key beats a subscription, and is billed. */
export function environmentOf(card: Pick<Card, 'environment' | 'signIn'>, given: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out = new Set(foreignKeys(card, given));
  return { ...Object.fromEntries(Object.entries(given).filter(([name, value]) => value !== undefined && !out.has(name))), ...card.environment };
}

export const foreignKeys = (card: Pick<Card, 'signIn'>, given: NodeJS.ProcessEnv): string[] =>
  Object.keys(given).filter((name) => isKey(name) && !card.signIn?.keys.includes(name));
