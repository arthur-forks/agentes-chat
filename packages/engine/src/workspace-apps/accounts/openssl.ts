/**
 * The `openssl` program, run as a child of the server for what Bun can't do of a certificate (ADR 0408 §5). What goes in
 * and what comes out are pipes: neither a file nor a password is ever in its arguments, its environment, on the disk or in
 * a log.
 */
import { spawn } from "node:child_process";
import type { EventEmitter } from "node:events";
import type { Writable } from "node:stream";
import { APP_CERTIFICATE_OPEN_MS, APP_CERTIFICATES_AT_ONCE } from "@agenteschat/adapters";

/** What it printed, or why it did nothing: `missing` where there is no such program here. */
export type OpensslRun = { out: Buffer } | { failed: "missing" | "stopped" } | { failed: "refused"; said: string };
export interface OpensslAsked {
  args: string[];
  stdin: Uint8Array;
  /** Read by the program as `fd:3`. */
  password?: string;
  /** The workspace it is for: one of a workspace's runs at a time, so that none keeps the others waiting. */
  orgId?: string;
  /** For tests: where it is. Null: nowhere. */
  program?: string | null;
}

/** Many times what a file of the largest size holds once it is opened. */
const SAID_BYTES = 1024 * 1024;

/** Whose runs are on now, and who waits, in the order they came. */
const running = new Set<string>();
const waiting: { orgId: string; begin: () => void }[] = [];
function beginNext() {
  while (running.size < APP_CERTIFICATES_AT_ONCE) {
    const at = waiting.findIndex(({ orgId }) => !running.has(orgId));
    const [next] = at === -1 ? [] : waiting.splice(at, 1);
    if (!next) return;
    running.add(next.orgId);
    next.begin();
  }
}
export async function runOpenssl(asked: OpensslAsked): Promise<OpensslRun> {
  const { orgId = "" } = asked;
  await new Promise<void>((begin) => {
    waiting.push({ orgId, begin });
    beginNext();
  });
  try {
    return await run(asked);
  } finally {
    running.delete(orgId);
    beginNext();
  }
}

function run({ args, stdin, password, program = Bun.which("openssl") }: OpensslAsked): Promise<OpensslRun> {
  if (!program) return Promise.resolve({ failed: "missing" });
  return new Promise((resolve) => {
    // Nothing of the server's own environment, where its secrets are.
    const child = spawn(program, args, { env: { LC_ALL: "C" }, stdio: ["pipe", "pipe", "pipe", "pipe"] });
    // Its own events aren't in its type here.
    const events = child as unknown as EventEmitter;
    events.once("error", () => resolve({ failed: "missing" }));
    // It never began, and has no pipes.
    if (child.pid === undefined) return;
    const said = { out: [] as Buffer[], error: [] as Buffer[] };
    let [size, isStopped] = [0, false];
    const stop = () => {
      isStopped = true;
      child.kill("SIGKILL");
    };
    const late = setTimeout(stop, APP_CERTIFICATE_OPEN_MS);
    const keep = (pieces: Buffer[]) => (piece: Buffer) => {
      size += piece.byteLength;
      if (size > SAID_BYTES) stop();
      else pieces.push(piece);
    };
    child.stdout.on("data", keep(said.out));
    child.stderr.on("data", keep(said.error));
    const secret = child.stdio[3] as Writable;
    // One that ends before it read them has said why already.
    for (const pipe of [child.stdin, secret]) pipe.on("error", () => {});
    events.once("close", (code: number | null) => {
      clearTimeout(late);
      if (isStopped) resolve({ failed: "stopped" });
      else if (code === 0) resolve({ out: Buffer.concat(said.out) });
      else resolve({ failed: "refused", said: Buffer.concat(said.error).toString("utf8") });
    });
    secret.end(password === undefined ? "" : `${password}\n`);
    child.stdin.end(stdin);
  });
}
