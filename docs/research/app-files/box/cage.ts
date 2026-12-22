// How one app's process is configured and started: workerd with the key and its two small workers, under the launcher
// with --more and V8's heap at 192 MB. After confinement/sbx.ts and cpu-rules-2/sbx.ts on research/app-sandbox-confinement.
import { existsSync } from "node:fs";
export const W = "/deps/node_modules/@cloudflare/workerd-linux-64/bin/workerd";
const LIBS = ["--rx", "/usr/lib", ...(existsSync("/lib64") ? ["--rx", "/lib64"] : [])];
export const caged = (dir: string) => ["/bench/bin/cage", "--best", "--more", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", dir, "--seccomp", "strict", "--", W, "serve", "--experimental", dir + "/config.capnp"];
export const config = (dir: string, key: string, heap: number) => `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "in-gate", worker = .inGate), (name = "out-gate", worker = .outGate),
    (name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "in-gate") ],
  v8Flags = ["--max-old-space-size=${heap}"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", compatibilityFlags = ["nodejs_compat"], globalOutbound = "out-gate" );
const inGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "APP", service = "app") ],
  modules = [ (name = "in.js", esModule = "export default { fetch(req, env) { if (req.headers.get('x-key') !== env.KEY) return new Response('refused: no key', { status: 403 }); const h = new Headers(req.headers); h.delete('x-key'); return env.APP.fetch(new Request(req, { headers: h })); } }") ] );
const outGate :Workerd.Worker = ( compatibilityDate = "2026-11-01", bindings = [ (name = "KEY", text = "${key}"), (name = "OUT", service = "out") ],
  modules = [ (name = "out.js", esModule = "export default { fetch(req, env) { const h = new Headers(req.headers); h.set('x-key', env.KEY); return env.OUT.fetch(new Request(req, { headers: h })); } }") ] );
`;
// the same with no key: the app's own requests go straight out
export const bare = (dir: string, heap: number) => `using Workerd = import "/workerd/workerd.capnp";
const config :Workerd.Config = (
  services = [ (name = "app", worker = .app), (name = "out", external = (address = "unix:${dir}/out.sock", http = (style = host, forwardedProtoHeader = "X-Forwarded-Proto"))) ],
  sockets = [ (name = "http", address = "unix:${dir}/app.sock", http = (), service = "app") ],
  v8Flags = ["--max-old-space-size=${heap}"],
);
const app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01", compatibilityFlags = ["nodejs_compat"], globalOutbound = "out" );
`;
