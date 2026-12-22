// The compiler's own API over standard input and output (`tsc --api --async`: JSON-RPC, no other program needed), so
// one confined process answers with the errors, what is deprecated, and the type at any place. "Unstable" by its name.
import { readFileSync } from "node:fs";
export type Diag = { fileName?: string; pos: number; end: number; code: number; category: number; text: string; reportsDeprecated?: boolean; messageChain?: Diag[]; relatedInformation?: Diag[] };
export class Compiler {
  private p; private buf = Buffer.alloc(0); private wait = new Map<number, { ok: (x: any) => void; no: (e: Error) => void }>(); private n = 0; private snapshot: any; private project: any;
  constructor(argv: string[], private cwd: string) {
    this.p = Bun.spawn([...argv, "--api", "--async", "--cwd", cwd], { stdin: "pipe", stdout: "pipe", stderr: "pipe", cwd, env: { HOME: cwd, ...(process.env.GOMEMLIMIT ? { GOMEMLIMIT: process.env.GOMEMLIMIT } : {}) } });
    void this.read();
  }
  get pid() { return this.p.pid; }
  get exited() { return this.p.exited; }
  private async read() {
    for await (const chunk of this.p.stdout as unknown as AsyncIterable<Uint8Array>) {
      this.buf = Buffer.concat([this.buf, chunk]);
      for (;;) {
        const h = this.buf.indexOf("\r\n\r\n"); if (h < 0) break;
        const len = +/Content-Length: (\d+)/i.exec(this.buf.subarray(0, h).toString())![1]!; if (this.buf.length < h + 4 + len) break;
        const m = JSON.parse(this.buf.subarray(h + 4, h + 4 + len).toString()); this.buf = this.buf.subarray(h + 4 + len);
        const w = this.wait.get(m.id); this.wait.delete(m.id); m.error ? w?.no(new Error(m.error.message)) : w?.ok(m.result);
      }
    }
    const err = await new Response(this.p.stderr).text(); for (const w of this.wait.values()) w.no(new Error("the compiler ended: " + err.slice(0, 300)));
  }
  call(method: string, params: unknown): Promise<any> {
    const id = ++this.n, body = JSON.stringify({ jsonrpc: "2.0", id, method, params });
    this.p.stdin.write(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`); this.p.stdin.flush();
    return new Promise((ok, no) => this.wait.set(id, { ok, no }));
  }
  async open(tsconfig: string) { await this.call("initialize", null); this.snapshot = await this.call("updateSnapshot", { openProjects: [tsconfig] }); this.project = this.snapshot.projects[0]; return this.snapshot; }
  private at(more: object = {}) { return { snapshot: this.snapshot.snapshot, project: this.project.id, ...more }; }
  errors(): Promise<Diag[]> { return Promise.all(["getSyntacticDiagnostics", "getProgramDiagnostics", "getGlobalDiagnostics", "getSemanticDiagnostics"].map((m) => this.call(m, this.at()))).then((l) => l.flat().filter(Boolean)); }
  async suggestions(file: string): Promise<Diag[]> { return (await this.call("getSuggestionDiagnostics", this.at({ file }))) ?? []; }
  types(file: string, positions: number[]): Promise<any[]> { return this.call("getTypesAtPositions", this.at({ file, positions })); }
  /** It stays up after SIGTERM, so it is ended the way the supervisor ends a stage. */ close() { this.p.kill("SIGKILL"); }
}
export const place = (file: string, pos: number, root = "") => { const t = readFileSync(file, "utf8").slice(0, pos).split("\n"); return `${file.replace(root, "")}(${t.length},${t.at(-1)!.length + 1})`; };
