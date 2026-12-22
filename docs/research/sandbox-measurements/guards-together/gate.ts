// Rule 5, calls in flight, as the server would keep it for one app.
//   calls       at most 100 in flight; the next one gets `limit_reached`
//   bytes       a call counts its input and the largest single answer the server has handed it so far. At or past 50 MiB
//               the next call, and the next statement of a call in flight, gets `limit_reached` before it runs
//   statements  at most 4 run at once, the rest wait in line
//   a Listener's long call counts toward neither number; its statements stand in the same line and meet the same limit
// `check` says when a statement that waited is held against the bytes: when its turn comes ("turn"), or only as it
// arrives ("arrival", the other way to read the sentence). `count: "all"` is a changed rule: a call counts every answer it
// was handed, not only the largest.
export type GateRules = { calls: number; bytes: number; statements: number; check: "turn" | "arrival"; count?: "all" };
export const RULE5: GateRules = { calls: 100, bytes: 50 * 2 ** 20, statements: 4, check: "turn" };
export class Gate {
  private held = new Map<string, { input: number; most: number; listener: boolean }>(); private running = 0; private line: (() => void)[] = []; private n = 0;
  most = { calls: 0, bytes: 0, running: 0, line: 0 }; refused = { calls: 0, bytes: 0, statements: 0 };
  constructor(public r: GateRules = RULE5) {}
  private counted = () => [...this.held.values()].filter((c) => !c.listener);
  bytes = () => this.counted().reduce((s, c) => s + c.input + c.most, 0);
  // the new call's id, or null: refused
  enter(input = 0, listener = false): string | null {
    if (!listener) {
      if (this.counted().length >= this.r.calls) { this.refused.calls++; return null; }
      if (this.bytes() >= this.r.bytes) { this.refused.bytes++; return null; }
    }
    const id = "c" + ++this.n; this.held.set(id, { input, most: 0, listener }); this.most.calls = Math.max(this.most.calls, this.counted().length); this.most.bytes = Math.max(this.most.bytes, this.bytes()); return id;
  }
  leave(id: string) { this.held.delete(id); }
  // runs one statement of a call; null: refused, and it never ran
  async statement(id: string, run: () => Promise<Uint8Array>): Promise<Uint8Array | null> {
    const full = () => this.bytes() >= this.r.bytes && (this.refused.statements++, true);
    if (full()) return null;
    if (this.running >= this.r.statements) { this.most.line = Math.max(this.most.line, this.line.length + 1); await new Promise<void>((ok) => this.line.push(ok)); if (this.r.check === "turn" && full()) { this.line.shift()?.(); return null; } }
    this.running++; this.most.running = Math.max(this.most.running, this.running);
    try { const b = await run(); const c = this.held.get(id); if (c) c.most = this.r.count === "all" ? c.most + b.byteLength : Math.max(c.most, b.byteLength); this.most.bytes = Math.max(this.most.bytes, this.bytes()); return b; }
    finally { this.running--; this.line.shift()?.(); }
  }
}
