/** The apps of the tests of the App sandbox's limits, honest and hostile, and what the tests share to run them. */
import { type AppAnswer, type AppCall, createAppSandbox } from "@agenteschat/adapters/app-sandbox";
import { toolCall } from "../../../../packages/adapters/test/app-sandbox-contract";
import type { Seen } from "./limits-service";

/** Runs where the server stands, only by `scripts/app-sandbox-test.sh`: the service with `limits.yml`, on Linux. */
export const LIMITS_URL = process.env.APP_SANDBOX_LIMITS === "1" ? process.env.APP_SANDBOX_TEST_URL : undefined;

/** The second port of `limits-service.ts`. */
const LIMITS_PORT = Number(process.env.APP_SANDBOX_SEEN_PORT ?? 3201);

export const MB = 2 ** 20;

/** Where time stands still between a call's requests, computing is counted in turns of a loop. */
const APP = `
import { waitUntil } from "cloudflare:workers";
const MB = 2 ** 20;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const compute = (turns) => { let x = 1; for (let i = 0; i < turns; i++) x = (x * 48271) % 2147483647; return x; };
const own = Math.random();
let served = 0;
let kept = [];
const tools = {
  count: () => ++served,
  who: () => own,
  compute: ({ turns }) => (compute(turns), "computed"),
  // Without a pause, as fast as the machine fills memory.
  floods: () => { for (;;) kept.push(new Uint8Array(8 * MB).fill(1)); },
  fillsHeap: () => { for (;;) kept.push(Array.from({ length: 100_000 }, (_, i) => i + 0.5)); },
  loops: () => { for (;;); },
  loopsAfter: () => { waitUntil(sleep(10).then(() => { for (;;); })); return "answered"; },
  // Grows by "step" MB every "every" ms up to "mb", holds that for "hold" ms and lets it go.
  grows: async ({ mb, step = 10, every = 50, hold = 0 }) => {
    const mine = [];
    for (let i = 0; i < mb; i += step) { mine.push(new Uint8Array(step * MB).fill(1)); await sleep(every); }
    await sleep(hold);
    return mine.length;
  },
  // Keeps a MiB more with every call, up to "mb".
  leaks: async ({ mb }) => { if (kept.length < mb) kept.push(new Uint8Array(MB).fill(1)); await sleep(5); return own; },
  // Reads rows, as a page does, and leaves garbage behind.
  reads: async () => (await (await fetch("http://hub/rows")).json()).length,
  wait: async ({ ms }) => { await sleep(ms); return own; },
  // A Listener with one connection for as long as it runs, that leaves when told to, unless it is "deaf".
  listens: async ({ deaf }, signal) => {
    const reader = (await fetch("http://hub/connect")).body.getReader();
    if (!deaf) signal.addEventListener("abort", () => reader.cancel());
    while (!(await reader.read()).done);
    return own;
  },
  // A Listener's burst: "pieces" of "turns" each, one after another.
  burst: async ({ pieces, turns }) => { for (let i = 0; i < pieces; i++) { compute(turns); await sleep(1); } return "handled"; },
};
export default { call: ({ name, input }, { signal }) => tools[name](input ?? {}, signal) };
`;

/** The same app, with 100 MB that it holds from its start. */
export const HEAVY = `${APP}
const ballast = new Uint8Array(100 * MB).fill(1);
tools.ballast = () => ballast.length;
`;

export const sandbox = createAppSandbox({
  url: LIMITS_URL ?? "http://app-sandbox.invalid",
  onFailure: (cause, times) => console.log("calls got no answer from the App sandbox:", cause, times),
});

let made = 0;
/** One app of the workspace `orgId`: calls it, with what the server answers it on the way. */
export function app(orgId: string, ask: AppCall["ask"] = () => new Response("ok")) {
  const id = `limits-${process.pid}-${++made}`;
  const version = { id, appId: `app-of-${id}`, orgId };
  return {
    appId: version.appId,
    call: (name: string, input?: unknown, more: Parameters<typeof toolCall>[2] = {}): Promise<AppAnswer> =>
      sandbox.call(toolCall(name, input, { version, ask, code: APP, timeoutMs: 60_000, ...more })),
  };
}
export type App = ReturnType<typeof app>;

/** An answer in a few words: `ok`, or why not. */
export const outcome = (answer: AppAnswer): string =>
  answer.ok ? "ok" : [answer.error.code, answer.error.reason ?? answer.error.what].filter(Boolean).join("/");

const side = async (path: string) => {
  const res = await fetch(`${(LIMITS_URL as string).replace(/:\d+$/, `:${LIMITS_PORT}`)}${path}`);
  if (!res.ok) throw new Error(`${path} answered ${res.status}`);
  return res;
};
/** What the container went through since this was last asked. */
export const seen = async (): Promise<Seen> => (await side("/seen")).json() as Promise<Seen>;
export const build = {
  /** Back once a build that then holds `mb` has begun. */
  start: async (mb: number) => void (await side(`/build?mb=${mb}`)),
  end: async () => void (await side("/build/end")),
};

/** Calls again and again until `on` says no; how each call came out, by outcome, and the slowest one's milliseconds. */
export async function keepCalling(on: () => boolean, call: () => Promise<AppAnswer>, everyMs = 0) {
  const outcomes: Record<string, number> = {};
  let slowest = 0;
  while (on()) {
    const from = performance.now();
    const how = outcome(await call());
    slowest = Math.max(slowest, performance.now() - from);
    outcomes[how] = (outcomes[how] ?? 0) + 1;
    if (everyMs) await Bun.sleep(everyMs);
  }
  return { outcomes, slowest: Math.round(slowest) };
}

/** The stand-in for an outside service that takes one connection for each account, and counts them. */
export function hub() {
  let open = 0;
  const told = { most: 0, opened: 0 };
  const ask: AppCall["ask"] = ({ signal }) => {
    told.most = Math.max(told.most, ++open);
    told.opened++;
    const closed = () => void open--;
    let left = false;
    const leave = () => {
      if (!left) closed();
      left = true;
    };
    signal.addEventListener("abort", leave, { once: true });
    return new Response(
      new ReadableStream({
        start: (stream) => stream.enqueue(new TextEncoder().encode("hello")),
        cancel: leave,
      }),
    );
  };
  return { told, ask };
}

/** 100 rows of 30 columns, about 77 KB: what a page reads. */
const ROWS = JSON.stringify(
  Array.from({ length: 100 }, (_, row) =>
    Object.fromEntries(Array.from({ length: 30 }, (_, c) => [`c${c}`, `row ${row} column ${c}`])),
  ),
);
export const rows: AppCall["ask"] = (_, whole) => whole(async () => ROWS);
