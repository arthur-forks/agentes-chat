import { APP_HEAP_MB } from "@agenteschat/adapters/app-guards";
import { type AppProgram, KEY_HEADER } from "@agenteschat/adapters/app-sandbox/protocol";

/** A module's name as a build writes it: text in the config needs no escaping, and no name leads out of a folder. */
const MODULE_NAME = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,199}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FLAG = /^[a-z0-9_]+$/;

/**
 * What V8 is held to, for each of the process's isolates (ADR 0402 §9): code that fills its heap meets this limit before
 * the supervisor's watch, and from a small heap V8 collects sooner than it would by itself.
 */
const V8_FLAGS = [
  `--max-old-space-size=${APP_HEAP_MB}`,
  "--initial-heap-size=8",
  "--max-semi-space-size=2",
  // For the platform's part of each isolate, which has V8 collect what its requests leave behind (`runtime.js`).
  "--expose-gc",
];
/** `tidy` of `runtime.js`, for the gates. */
const TIDY = "let passed = 0; const tidy = () => { if (++passed % 200 === 0) gc(); }; ";

/** A program that no process can start from: its build's fault, and told in its call. */
export class BadProgram extends Error {}

/** The files one process starts from, by name, in a folder of its own (`dir`). */
export function processFiles(program: AppProgram, dir: string, key: string | null): Record<string, string> {
  const names = [program.main, ...Object.keys(program.modules).filter((name) => name !== program.main)];
  const bad = names.find((name) => !MODULE_NAME.test(name) || program.modules[name] === undefined);
  if (bad !== undefined) throw new BadProgram(`not a module of the program: ${bad}`);
  if (!DATE.test(program.compatibilityDate)) throw new BadProgram(`not a date: ${program.compatibilityDate}`);
  if (!program.compatibilityFlags.every((flag) => FLAG.test(flag)))
    throw new BadProgram(`not the runtime's flags: ${program.compatibilityFlags}`);
  const files: Record<string, string> = {};
  const modules = names.map((name, i) => {
    files[`module-${i}`] = program.modules[name] as string;
    return `(name = "${name}", esModule = embed "module-${i}")`;
  });
  files["config.capnp"] = config(modules, program, dir, key);
  return files;
}

/**
 * The runtime's config: the app's worker, its way in and its way out, each a Unix socket in the process's own folder. No
 * other service exists, so no binding, disk or network is there to reach. Where Landlock doesn't cover Unix sockets, two
 * workers of the platform stand at the sockets with this process's key: one refuses a call that comes without it, the
 * other adds it to everything the app sends out (ADR 0402 §4).
 */
function config(
  modules: string[],
  { compatibilityDate: date, compatibilityFlags }: AppProgram,
  dir: string,
  key: string | null,
): string {
  const gates = key
    ? `
const inGate :Workerd.Worker = (
  compatibilityDate = "${date}",
  bindings = [ (name = "KEY", text = "${key}"), (name = "APP", service = "app") ],
  modules = [ (name = "in.js", esModule = "${TIDY}export default { fetch(req, env) { tidy(); if (req.headers.get('${KEY_HEADER}') !== env.KEY) return new Response(null, { status: 403 }); const headers = new Headers(req.headers); headers.delete('${KEY_HEADER}'); return env.APP.fetch(new Request(req, { headers })); } }") ],
);
const outGate :Workerd.Worker = (
  compatibilityDate = "${date}",
  bindings = [ (name = "KEY", text = "${key}"), (name = "OUT", service = "out") ],
  modules = [ (name = "out.js", esModule = "${TIDY}export default { fetch(req, env) { tidy(); const headers = new Headers(req.headers); headers.set('${KEY_HEADER}', env.KEY); return env.OUT.fetch(new Request(req, { headers })); } }") ],
  globalOutbound = "out",
);
`
    : "";
  return `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [
    (name = "app", worker = .app),${key ? '\n    (name = "in-gate", worker = .inGate),\n    (name = "out-gate", worker = .outGate),' : ""}
    (name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))),
    (name = "internet", network = (allow = [])),
  ],
  sockets = [ (name = "in", address = "unix:${dir}/in.sock", http = (), service = "${key ? "in-gate" : "app"}") ],
  v8Flags = [ ${V8_FLAGS.map((flag) => `"${flag}"`).join(", ")} ],
);
const app :Workerd.Worker = (
  modules = [ ${modules.join(", ")} ],
  compatibilityDate = "${date}",
  compatibilityFlags = [ ${compatibilityFlags.map((flag) => `"${flag}"`).join(", ")} ],
  globalOutbound = "${key ? "out-gate" : "out"}",
);
${gates}`;
}
