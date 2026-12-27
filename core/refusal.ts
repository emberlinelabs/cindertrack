/** Something a person or program may not do or cannot do, in words they can read. */
export class Refusal extends Error {
  status: number;
  code: string;
  text: string;
  /** Goes out beside them, for a program to go on with. */
  more: Record<string, unknown>;
  constructor(status: number, code: string, text: string, more: Record<string, unknown> = {}) {
    super(text);
    this.status = status;
    this.code = code;
    this.text = text;
    this.more = more;
  }
}
