import type { ChatLine, ClientFrame, ServerFrame } from '../../../protocol/wire.ts';
import type { Item, ItemKind, ItemOf } from '../../../protocol/items.ts';

/** The page's end of a line whose other end is the test. */
export class FakeSocket {
  static all: FakeSocket[] = [];
  static get last(): FakeSocket {
    return FakeSocket.all.at(-1)!;
  }
  readyState = 0;
  sent: ClientFrame[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((event: { data: string }) => void) | null = null;
  onclose: (() => void) | null = null;

  constructor() {
    FakeSocket.all.push(this);
  }
  send(text: string): void {
    this.sent.push(JSON.parse(text));
  }
  close(): void {
    if (this.readyState === 3) return;
    this.readyState = 3;
    this.onclose?.();
  }
  opens(): this {
    this.readyState = 1;
    this.onopen?.();
    return this;
  }
  says(frame: ServerFrame): this {
    this.onmessage?.({ data: JSON.stringify(frame) });
    return this;
  }
  /** Opened and let in. */
  greets(chats: ChatLine[] = []): this {
    return this.opens().says({ type: 'lists', whole: true, projects: [], chats, goals: [], gone: [] });
  }
  of<T extends ClientFrame['type']>(type: T): Extract<ClientFrame, { type: T }>[] {
    return this.sent.filter((frame): frame is Extract<ClientFrame, { type: T }> => frame.type === type);
  }
}

export const openFake = () => new FakeSocket() as unknown as WebSocket;

export const chatLine = (id: string, more: Partial<ChatLine> = {}): ChatLine => ({
  id, projectId: 'p', title: `Chat ${id}`, adapter: 'scripted', options: { model: null, effort: null, permission: 'ask', fast: false },
  state: 'resting', parentChatId: null, doing: null, since: null, background: [], warmUntil: null, context: null, queue: [], queueHeld: false,
  draft: null, unread: false, pinned: false, sleepsUntil: null, archivedAt: null, folder: '/p', branch: null, cursor: { epoch: 0, seq: 0 },
  createdAt: 1, changedAt: 1, ...more,
});

export function row<K extends ItemKind>(seq: number, kind: K, body: ItemOf<K>['body'], more: Partial<Item> = {}): ItemOf<K> {
  return { itemId: `i${seq}`, firstSeq: seq, lastSeq: seq, at: seq * 1000, turnId: null, parent: null, kind, body, ...more } as ItemOf<K>;
}
export const words = (seq: number, text: string, more: Partial<Item> = {}, who: 'agent' | 'person' = 'agent') =>
  row(seq, 'words', { who, text, files: [] }, more);

/** A request that says how much has gone out, answered by the `fetch` of the test. `holds`: it goes on when the test calls `goOn`. */
export class FakeRequest extends EventTarget {
  static all: FakeRequest[] = [];
  static holds = false;
  upload: { onprogress: ((event: { loaded: number; total: number }) => void) | null } = { onprogress: null };
  status = 0;
  responseText = '';
  isAborted = false;
  goOn: () => void = () => {};
  #to: [string, string] = ['', ''];
  constructor() {
    super();
    FakeRequest.all.push(this);
  }
  open(method: string, where: string): void {
    this.#to = [method, where];
  }
  setRequestHeader(): void {}
  abort(): void {
    this.isAborted = true;
    this.dispatchEvent(new Event('loadend'));
  }
  async send(body: Blob): Promise<void> {
    if (FakeRequest.holds) await new Promise<void>((done) => (this.goOn = done));
    const answer = await fetch(this.#to[1], { method: this.#to[0], body }).catch(() => null);
    [this.status, this.responseText] = [answer?.status ?? 0, (await answer?.text()) ?? ''];
    this.dispatchEvent(new Event('loadend'));
  }
}
