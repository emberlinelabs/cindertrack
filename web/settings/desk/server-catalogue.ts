import type { Server } from '../../../protocol/agent-files.ts';

export interface KnownServer {
  /** As an agent calls it. */
  name: string;
  label: string;
  server: Server;
  needs: 'nothing' | 'sign-in' | 'key';
  /** The page of its maker from which its command or address was taken. */
  source: string;
}

/**
 * A few servers many people use, each as the public page of its maker said on 2026-12-25. Whoever adds one reads that page and writes only what stands
 * there; where the maker offers a way that can change nothing, that is the one.
 */
export const catalogue: KnownServer[] = [
  { name: 'playwright', label: 'Playwright', server: { command: 'npx', args: ['@playwright/mcp@latest'] }, needs: 'nothing', source: 'https://github.com/microsoft/playwright-mcp' },
  { name: 'chrome-devtools', label: 'Chrome DevTools', server: { command: 'npx', args: ['-y', 'chrome-devtools-mcp@latest'] }, needs: 'nothing', source: 'https://github.com/ChromeDevTools/chrome-devtools-mcp' },
  { name: 'context7', label: 'Context7', server: { address: 'https://mcp.context7.com/mcp' }, needs: 'nothing', source: 'https://github.com/upstash/context7' },
  { name: 'deepwiki', label: 'DeepWiki', server: { address: 'https://mcp.deepwiki.com/mcp' }, needs: 'nothing', source: 'https://docs.devin.ai/work-with-devin/deepwiki-mcp' },
  { name: 'cloudflare-docs', label: 'Cloudflare Docs', server: { address: 'https://docs.mcp.cloudflare.com/mcp' }, needs: 'nothing', source: 'https://github.com/cloudflare/mcp-server-cloudflare' },
  { name: 'github', label: 'GitHub', server: { address: 'https://api.githubcopilot.com/mcp/', headers: { Authorization: 'Bearer ${GITHUB_PERSONAL_ACCESS_TOKEN}' } }, needs: 'key', source: 'https://github.com/github/github-mcp-server' },
  { name: 'linear', label: 'Linear', server: { address: 'https://mcp.linear.app/mcp' }, needs: 'sign-in', source: 'https://linear.app/docs/mcp' },
  { name: 'atlassian', label: 'Atlassian', server: { address: 'https://mcp.atlassian.com/v2/mcp' }, needs: 'sign-in', source: 'https://support.atlassian.com/atlassian-rovo-mcp-server/docs/getting-started-with-the-atlassian-remote-mcp-server/' },
  { name: 'notion', label: 'Notion', server: { address: 'https://mcp.notion.com/mcp' }, needs: 'sign-in', source: 'https://developers.notion.com/docs/get-started-with-mcp' },
  { name: 'sentry', label: 'Sentry', server: { address: 'https://mcp.sentry.dev/mcp' }, needs: 'sign-in', source: 'https://docs.sentry.io/product/sentry-mcp/' },
  { name: 'supabase', label: 'Supabase', server: { address: 'https://mcp.supabase.com/mcp?read_only=true' }, needs: 'sign-in', source: 'https://supabase.com/docs/guides/getting-started/mcp' },
  { name: 'vercel', label: 'Vercel', server: { address: 'https://mcp.vercel.com' }, needs: 'sign-in', source: 'https://vercel.com/docs/mcp/vercel-mcp' },
  { name: 'stripe', label: 'Stripe', server: { address: 'https://mcp.stripe.com' }, needs: 'sign-in', source: 'https://docs.stripe.com/mcp' },
  { name: 'hugging-face', label: 'Hugging Face', server: { address: 'https://huggingface.co/mcp' }, needs: 'sign-in', source: 'https://huggingface.co/docs/hub/hf-mcp-server' },
];
