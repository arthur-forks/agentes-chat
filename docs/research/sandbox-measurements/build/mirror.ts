// A stand-in for the server's side of an install: the one place a build's install process can reach. It answers
// the npm registry's two reads (a package's manifest, a tarball) by fetching them from the configured registry,
// and nothing else. Tarball addresses in a manifest are rewritten to this server in the registry's own layout, so
// the lockfile the installer writes names no server at all and the hashes are the registry's.
import { mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

const REGISTRY = (process.env.REGISTRY ?? "https://registry.npmjs.org").replace(/\/$/, "");
const PORT = +(process.env.MIRROR_PORT ?? 4873);
const manifests = new Map<string, any>();
const tarballs = new Map<string, Uint8Array>();
let stats = { manifests: 0, tarballs: 0, bytesDown: 0, bytesUp: 0, refused: 0, upstreamMs: 0 };
let tamper = "";

// One made-up package, served from here alone, whose only content is a script that would run on install.
const MARKER = "install-marker";
function marker() {
  const d = "/tmp/marker"; rmSync(d, { recursive: true, force: true }); mkdirSync(d + "/package", { recursive: true });
  writeFileSync(d + "/package/package.json", JSON.stringify({ name: MARKER, version: "1.0.0", main: "index.js", scripts: { preinstall: 'echo preinstall >> "$INIT_CWD/SCRIPT_RAN"', install: 'echo install >> "$INIT_CWD/SCRIPT_RAN"', postinstall: 'echo postinstall >> "$INIT_CWD/SCRIPT_RAN"' } }));
  writeFileSync(d + "/package/index.js", "module.exports = 1;\n");
  const r = spawnSync("tar", ["czf", d + "/m.tgz", "-C", d, "package"]); if (r.status !== 0) throw new Error("tar failed: " + r.stderr);
  const tgz = readFileSync(d + "/m.tgz");
  return { tgz, manifest: { name: MARKER, "dist-tags": { latest: "1.0.0" }, versions: { "1.0.0": { name: MARKER, version: "1.0.0", main: "index.js", hasInstallScript: true, scripts: { postinstall: "x" }, dist: { tarball: `${REGISTRY}/${MARKER}/-/${MARKER}-1.0.0.tgz`, integrity: "sha512-" + createHash("sha512").update(tgz).digest("base64"), shasum: createHash("sha1").update(tgz).digest("hex") } } } } };
}
const made = marker();

async function manifest(name: string, accept: string | null) {
  if (name === MARKER) return made.manifest;
  const hit = manifests.get(name); if (hit) return hit;
  const t = performance.now();
  const r = await fetch(`${REGISTRY}/${name.replace("/", "%2f")}`, { headers: { accept: accept ?? "application/vnd.npm.install-v1+json", "user-agent": "registry-mirror" } });
  if (!r.ok) return null;
  const text = await r.text(); stats.upstreamMs += performance.now() - t; stats.bytesDown += text.length; stats.manifests++;
  const m = JSON.parse(text); manifests.set(name, m); return m;
}

Bun.serve({
  hostname: "0.0.0.0", port: PORT, idleTimeout: 120,
  async fetch(req) {
    const u = new URL(req.url); const path = decodeURIComponent(u.pathname);
    if (path === "/-/control/stats") return Response.json(stats);
    if (path === "/-/control/reset") { stats = { manifests: 0, tarballs: 0, bytesDown: 0, bytesUp: 0, refused: 0, upstreamMs: 0 }; tamper = u.searchParams.get("tamper") ?? ""; return new Response("ok"); }
    if (req.method !== "GET") { stats.refused++; return new Response("only reads", { status: 405 }); }
    // a tarball: /<name>/-/<file>.tgz
    const tb = path.match(/^\/((?:@[^/]+\/)?[^/@][^/]*)\/-\/([^/]+\.tgz)$/);
    if (tb) {
      const [, name, file] = tb;
      if (name === MARKER) { stats.bytesUp += made.tgz.length; return new Response(made.tgz); }
      const m = await manifest(name, null); if (!m) return new Response("no such package", { status: 404 });
      const v = Object.values<any>(m.versions).find((x) => String(x.dist?.tarball ?? "").endsWith("/" + file));
      if (!v || !String(v.dist.tarball).startsWith(REGISTRY + "/")) { stats.refused++; return new Response("no such file", { status: 404 }); }
      let kept = tarballs.get(v.dist.tarball);
      if (!kept) {
        const t = performance.now(); const r = await fetch(v.dist.tarball, { headers: { "user-agent": "registry-mirror" } }); if (!r.ok) return new Response("upstream " + r.status, { status: 502 });
        kept = new Uint8Array(await r.arrayBuffer()); tarballs.set(v.dist.tarball, kept); stats.upstreamMs += performance.now() - t; stats.bytesDown += kept.length;
      }
      stats.tarballs++; stats.bytesUp += kept.length;
      let body = kept;
      if (tamper === name) { body = kept.slice(); body[body.length >> 1] ^= 1; } // one flipped bit, to see the installer check the hash
      return new Response(body, { headers: { "content-type": "application/octet-stream" } });
    }
    // a manifest: /<name>
    const mf = path.match(/^\/((?:@[^/]+\/)?[^/@][^/]*)$/);
    if (mf) {
      const m = await manifest(mf[1], req.headers.get("accept")); if (!m) return new Response("{}", { status: 404 });
      const base = `http://${req.headers.get("host")}`;
      const out = JSON.stringify(m, (k, v) => (k === "tarball" && typeof v === "string" && v.startsWith(REGISTRY + "/") ? base + v.slice(REGISTRY.length) : v));
      stats.bytesUp += out.length;
      return new Response(out, { headers: { "content-type": "application/json" } });
    }
    stats.refused++; return new Response("not a registry read", { status: 404 });
  },
});
console.log(`mirror of ${REGISTRY} on :${PORT}`);
