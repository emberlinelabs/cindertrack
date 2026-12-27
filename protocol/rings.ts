import { z } from 'zod';

/** What a person hears of: a question, a goal that is ready, a turn that failed or met a limit, and every end of a turn. */
export const RingsForSchema = z.object({ asks: z.boolean(), ready: z.boolean(), failed: z.boolean(), done: z.boolean() });
export type RingsFor = z.infer<typeof RingsForSchema>;
export const allRings: RingsFor = { asks: true, ready: true, failed: true, done: false };

/** `/api/webhooks…`: calls to addresses of the person when something happens. */
export const HookEventSchema = z.enum(['needs-you', 'ready', 'failed', 'done']);
export type HookEvent = z.infer<typeof HookEventSchema>;

export const WebhookSchema = z.object({
  id: z.string(),
  address: z.string(),
  events: z.array(HookEventSchema),
  /** The title of the chat and the last words of its agent go along. */
  words: z.boolean(),
  on: z.boolean(),
});
export type Webhook = z.infer<typeof WebhookSchema>;

export const DeliverySchema = z.object({
  state: z.enum(['waiting', 'sent', 'failed']),
  id: z.string(),
  hook: z.string(),
  event: z.union([HookEventSchema, z.literal('try')]),
  at: z.number(),
  /** When it is tried again. */
  next: z.number().nullable(),
  tries: z.number().int(),
  /** What the other side answered; null: it did not. */
  code: z.number().nullable(),
  why: z.string().nullable(),
});
export type Delivery = z.infer<typeof DeliverySchema>;

/** `GET /api/webhooks`. */
export const WebhooksSchema = z.object({ hooks: z.array(WebhookSchema), sent: z.array(DeliverySchema) });
/** `POST /api/webhooks`: a new one (`id` null) answers with its key, once. */
export const WebhookWishSchema = z.object({ id: z.string().nullable(), address: z.string().trim().min(1).max(2000), events: z.array(HookEventSchema).min(1), words: z.boolean(), on: z.boolean() });
export const WebhookMadeSchema = z.object({ hook: WebhookSchema, key: z.string().nullable() });
