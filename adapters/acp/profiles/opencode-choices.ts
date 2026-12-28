import type { AgentOptions, Permission } from '../../../protocol/commands.ts';
import { modeNamed } from '../models.ts';
import { fieldsOf, trouble, type Fields, type Profile } from '../profile.ts';
import type { News, OpenCodeServer } from './opencode-server.ts';

/** Model, effort and mode of a session of OpenCode, which either of its two clients may choose. */

interface Model { providerID: string; id: string; variant?: string }
interface Offer extends Model { variants: { id: string }[]; limit?: { context?: number }; enabled?: boolean }

const nameOf = (model: Model | null) => (model ? `${model.providerID}/${model.id}` : undefined);
const effortOf = (model: Model | null) => model?.variant ?? 'default';

export interface Chosen { model?: string; effort?: string; permission?: Permission }

/** `place`: the folder of the chat, as a request names it. */
export async function openChoices(profile: Profile, server: OpenCodeServer, place: string, session: Fields) {
  let agent = session.agent as string | undefined;
  let offers: Offer[] = [];
  let agents: string[] = [];
  /** What was chosen from here and OpenCode has not told yet: that is no news. */
  const ours: string[] = [];

  const look = async () => {
    offers = ((await server.call('GET', `/api/model?${place}`)) as Offer[]).filter(({ enabled }) => enabled !== false);
    agents = ((await server.call('GET', `/api/agent?${place}`)) as { id: string }[]).map(({ id }) => id);
  };
  await look();
  // One that never chose a model has the standard one, and its own program says so with its first message.
  let model = (session.model ?? (await server.call('GET', `/api/model/default?${place}`))) as Model | null;

  const choose = async (what: 'model' | 'agent', value: Model | string, sign: string) => {
    ours.push(sign);
    await server.call('POST', `/api/session/${session.id}/${what}`, { [what]: value }).catch((error) => {
      ours.splice(ours.indexOf(sign), 1);
      throw error;
    });
  };

  return {
    get model() { return nameOf(model); },
    /** Tokens of context. */
    sizeOf: (its: unknown) => offers.find((one) => nameOf(one) === nameOf(its as Model | null))?.limit?.context,
    /** The session as it was chosen here. OpenCode takes any name for an agent, also of one it does not have, so both are looked up first. */
    async apply(wanted: AgentOptions): Promise<void> {
      const mode = modeNamed(profile, wanted.permission);
      const name = wanted.model ?? nameOf(model);
      if (!agents.includes(mode!) || !offers.some((one) => nameOf(one) === name)) await look();
      if (!agents.includes(mode!)) throw trouble('no-permission', `${profile.label} does not offer the mode "${mode}" here, which the chosen permission needs.`);
      const offer = offers.find((one) => nameOf(one) === name);
      if (wanted.model !== null && !offer) throw trouble('no-model', `${profile.label} does not offer the model ${wanted.model}.`);
      // An effort this model does not have is left out.
      const variant = offer?.variants.some(({ id }) => id === wanted.effort) ? wanted.effort! : 'default';
      if (offer && (name !== nameOf(model) || variant !== effortOf(model))) {
        const next = { providerID: offer.providerID, id: offer.id, variant };
        await choose('model', next, `${name} ${variant}`);
        model = next;
      }
      if (agent !== mode) {
        await choose('agent', mode!, mode!);
        agent = mode;
      }
    },
    /** What somebody has chosen over there. `mode`: one that stands for no permission of ours. */
    heard({ type, data }: News, permission: Permission): Chosen & { mode?: string } {
      const next = type === 'session.model.selected' ? (fieldsOf(data.model) as unknown as Model) : null;
      const at = ours.indexOf(next ? `${nameOf(next)} ${effortOf(next)}` : String(data.agent));
      if (at >= 0) {
        ours.splice(at, 1);
        return {};
      }
      if (next) {
        const before = model;
        model = next;
        return { ...(nameOf(next) !== nameOf(before) && { model: nameOf(next)! }), ...(effortOf(next) !== effortOf(before) && { effort: effortOf(next) }) };
      }
      agent = String(data.agent);
      const its = profile.standsFor?.[agent] ?? (Object.entries(profile.modes) as [Permission, string][]).find(([, mode]) => mode === agent)?.[0];
      return its ? (its === permission ? {} : { permission: its }) : { mode: agent };
    },
  };
}
export type Choices = Awaited<ReturnType<typeof openChoices>>;
