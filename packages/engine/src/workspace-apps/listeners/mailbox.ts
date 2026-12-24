/** The messages of one copy that this process runs, for as long as it does (ADR 0407 §5). */

/** What the copy's handler answered, as JSON knows it, or how it failed. */
export type Answered = { ok: true; value: unknown } | { ok: false; appCode: string; message: string } | { ok: false };

/** Why nobody answers a message. */
type Refusal = "not_running" | "stopping" | "timed_out" | "answer_too_large";
export type Settled = Answered | { refused: Refusal };
/** A message, as JSON. */
interface Message {
  id: string;
  message: string;
}

export class Mailbox {
  /** Its code registered a handler (`run.onMessage`). */
  private handles = false;
  private told = false;
  private over = false;
  private readonly waiting: Message[] = [];
  private readonly open = new Map<string, (settled: Settled) => void>();
  private asker: ((next: Message | null) => void) | null = null;

  constructor(
    readonly generation: number,
    private readonly answerBytes: number,
    private readonly left: () => void,
  ) {}

  get takes(): boolean {
    return this.handles && !this.told && !this.over;
  }
  /** It was told to stop, and takes nothing new. */
  get stopping(): boolean {
    return this.told && !this.over;
  }

  send(message: string, ms: number): Promise<Settled> {
    const id = crypto.randomUUID();
    const { promise, resolve } = Promise.withResolvers<Settled>();
    const timer = setTimeout(() => resolve({ refused: "timed_out" }), ms);
    this.open.set(id, resolve);
    this.waiting.push({ id, message });
    this.hand();
    return promise.finally(() => {
      clearTimeout(timer);
      this.open.delete(id);
      // One nobody waits for any more isn't handed over.
      const at = this.waiting.findIndex((one) => one.id === id);
      if (at >= 0) this.waiting.splice(at, 1);
    });
  }

  /** The next message for its handler. Null: none came within `ms`, or its call is over. */
  next(ms: number, signal: AbortSignal): Promise<Message | null> {
    this.handles = true;
    // Asked again, so the answer to the question before was lost with it.
    this.asker?.(null);
    const { promise, resolve } = Promise.withResolvers<Message | null>();
    const none = () => resolve(null);
    const timer = setTimeout(none, ms);
    signal.addEventListener("abort", none, { once: true });
    this.asker = resolve;
    this.hand();
    return promise.finally(() => {
      clearTimeout(timer);
      signal.removeEventListener("abort", none);
      if (this.asker === resolve) this.asker = null;
    });
  }

  private hand() {
    const [first] = this.waiting;
    if (!first || !this.asker) return;
    this.waiting.shift();
    this.asker(first);
    this.asker = null;
  }

  answer(id: string, answered: Answered) {
    const settle = this.open.get(id);
    if (answered.ok && Buffer.byteLength(JSON.stringify(answered.value) ?? "") > this.answerBytes)
      settle?.({ refused: "answer_too_large" });
    else settle?.(answered);
  }
  /** Its answer was more than the server takes in, or it is on its way out and gave the message back. */
  refuse(id: string, refused: Refusal) {
    this.open.get(id)?.({ refused });
  }

  tell() {
    this.told = true;
  }
  end() {
    this.over = true;
    this.asker?.(null);
    for (const settle of this.open.values()) settle({ refused: "not_running" });
    this.left();
  }
}
