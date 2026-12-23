/**
 * An app that uses each of Node's modules once, for what most code asks of it: `node.test.ts` runs it in the App sandbox
 * and in Node, and holds the guide's list of modules to what came of it (`packages/app/skills/what-code-runs-on.md`).
 */
import { defineApp, query, z } from "@agenteschat/app";

// biome-ignore lint/suspicious/noExplicitAny: a module by its name has no type
type Use = (module: any, service: string) => unknown;

const once = (emitter: { once(name: string, heard: (...args: unknown[]) => void): unknown }, name: string) =>
  new Promise((done, failed) => {
    emitter.once("error", failed);
    emitter.once(name, done);
  });

const USES: Record<string, Use> = {
  assert: (m) => m.equal(1, 1),
  "assert/strict": (m) => m.equal(1, 1),
  async_hooks: (m) => new m.AsyncLocalStorage().run(1, () => {}),
  buffer: (m) => m.Buffer.from("a"),
  child_process: (m) => {
    const { error } = m.spawnSync("true");
    if (error) throw error;
  },
  cluster: (m) => m.setupPrimary(),
  console: (m) => new m.Console({ stdout: process.stdout }),
  constants: (m) => m.SIGTERM.toFixed(),
  crypto: (m) => m.createHash("sha256").update("a").digest("hex"),
  dgram: (m) => {
    const socket = m.createSocket("udp4");
    const listening = once(socket, "listening");
    socket.bind(0);
    return listening.finally(() => socket.close());
  },
  diagnostics_channel: (m) => m.channel("a").publish(1),
  dns: (m) =>
    new Promise((done, failed) => m.lookup("localhost", (error: unknown) => (error ? failed(error) : done(1)))),
  "dns/promises": (m) => m.lookup("localhost"),
  domain: (m) => m.createDomain().run(() => {}),
  events: (m) => new m.EventEmitter().emit("a"),
  fs: (m) => {
    m.writeFileSync("/tmp/a-file", "text");
    if (m.readFileSync("/tmp/a-file", "utf8") !== "text") throw new Error("another text");
  },
  "fs/promises": (m) => m.readdir("/tmp"),
  http: (m, service) => once(m.get(`${service}/once`), "response"),
  http2: (m) => m.createServer().close(),
  https: (m) =>
    m
      .request("https://127.0.0.1:9/")
      .on("error", () => {})
      .destroy(),
  inspector: (m) => new m.Session().connect(),
  "inspector/promises": (m) => new m.Session().connect(),
  module: (m) => m.createRequire("file:///app/index.js")("node:path").join("a"),
  net: (m, service) => {
    const { hostname, port } = new URL(service);
    const socket = m.connect(Number(port), hostname);
    return once(socket, "connect").finally(() => socket.destroy());
  },
  os: (m) => m.cpus().length.toFixed(),
  path: (m) => m.join("a", "b"),
  "path/posix": (m) => m.join("a", "b"),
  "path/win32": (m) => m.join("a", "b"),
  perf_hooks: (m) => m.performance.now(),
  process: (m) => m.nextTick(() => {}),
  punycode: (m) => m.toASCII("ação.example"),
  querystring: (m) => m.parse("a=1"),
  readline: (m) => {
    const { PassThrough } = process.getBuiltinModule("node:stream");
    const input = new PassThrough();
    const line = once(m.createInterface({ input }), "line");
    input.end("a line\n");
    return line;
  },
  "readline/promises": (m) => {
    const { PassThrough } = process.getBuiltinModule("node:stream");
    const input = new PassThrough();
    const answer = m.createInterface({ input, output: new PassThrough() }).question("a question");
    input.end("an answer\n");
    return answer;
  },
  repl: (m) => {
    const { PassThrough } = process.getBuiltinModule("node:stream");
    m.start({ input: new PassThrough(), output: new PassThrough() }).close();
  },
  stream: (m) => m.Readable.from(["a"]).read(),
  "stream/consumers": (m) => m.text(new Blob(["a"]).stream()),
  "stream/promises": (m) => {
    const { PassThrough, Readable } = process.getBuiltinModule("node:stream");
    return m.pipeline(Readable.from(["a"]), new PassThrough().resume());
  },
  "stream/web": (m) => new m.ReadableStream().cancel(),
  string_decoder: (m) => new m.StringDecoder("utf8").end(Buffer.from("a")),
  sys: (m) => m.inspect({}),
  timers: (m) => m.clearTimeout(m.setTimeout(() => {}, 1)),
  "timers/promises": (m) => m.setTimeout(1),
  tls: (m) => m.createServer().close(),
  tty: (m) => m.isatty(1),
  url: (m) => m.fileURLToPath("file:///a"),
  util: (m) => m.inspect({}),
  "util/types": (m) => m.isDate(new Date()),
  v8: (m) => m.deserialize(m.serialize({ a: 1 })),
  vm: (m) => m.runInNewContext("1 + 1"),
  wasi: (m) => new m.WASI({ version: "preview1" }),
  worker_threads: (m) => new m.Worker("0", { eval: true }).terminate(),
  zlib: (m) => m.gunzipSync(m.gzipSync("a")),
};

async function use(name: string, service: string) {
  let module: unknown;
  try {
    module = process.getBuiltinModule(name);
  } catch {}
  if (!module) return "missing";
  try {
    await new Promise((done, failed) => {
      // Told by a timer, since the runtime ends a call that waits for what can never come.
      setTimeout(() => failed("nothing in 2 s"), 2000);
      Promise.resolve(USES[name]?.(module, service)).then(done, failed);
    });
    return "works";
  } catch (error) {
    return `throws ${error}`;
  }
}

export default defineApp({
  name: "Modules",
  description: "Node's modules, each used once",
  language: "en",
  tools: {
    ask: query({ description: "Uses them", input: z.object({ service: z.string() }) }, async (_ctx, { service }) => {
      // Tracing is there for Node's main thread alone, and the tests' Node runs an app in another.
      const known = process
        .getBuiltinModule("node:module")
        .builtinModules.filter((name) => !/^_|^node:|^trace_events$/.test(name));
      const tried = [...new Set([...known, ...Object.keys(USES)])].map(async (name) => [
        name,
        name in USES ? await use(name, service) : "not tried",
      ]);
      return Object.fromEntries(await Promise.all(tried)) as Record<string, string>;
    }),
  },
});
