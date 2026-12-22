// Does a bundle written in plain ASCII mean the same? Each small piece of code runs in workerd as it is and with every letter
// outside ASCII escaped, in two ways:
//   plain   every UTF-16 unit becomes \uXXXX, wherever it stands (what the bundles measured here have)
//   heed    the same, but a backslash that already stands before the letter goes with it
//   built   the code as Bun prints it, then `heed`: the order a build would have
// Then the real bundles: where their letters outside ASCII stand.   Runs in the product's image, no network.
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { raw, sleep, LIBS, W } from "./lib";
const hex = (t: string) => [...Array(t.length).keys()].map((i) => "\\u" + t.charCodeAt(i).toString(16).padStart(4, "0")).join("");
export const FORMS: Record<string, (s: string) => string> = { plain: (s) => s.replace(/[^\x00-\x7f]/g, hex), heed: (s) => s.replace(/(\\*)([^\x00-\x7f])/g, (_, b: string, c: string) => (b.length % 2 ? b.slice(1) : b) + hex(c)) };
const print = new Bun.Transpiler({ loader: "js", target: "browser" }); FORMS.built = (s) => FORMS.heed(print.transformSync(`globalThis.v = ${s};`).trim().replace(/^globalThis\.v = /, "").replace(/;$/, ""));
const B = "\\"; // name: code that gives a value
const CASES: Record<string, string> = {
  "string, BMP": `"São Paulo – 你好"`, "string, emoji": `"👍🏽 ok"`, "string, emoji by length and code point": `["👍".length, "👍".codePointAt(0)]`, "string, U+2028": `"a\u2028b"`, "string, a backslash before the letter": `"a${B}éb"`, "string, two backslashes before it": `"a${B}${B}éb"`,
  "template": "`olá ${1 + 1} ção 👍`", "template, a backslash before the letter": "`a" + B + "éb`", "tagged template, cooked": "((s) => s[0])`ção`", "String.raw": "String.raw`ção`", "a tag that reads .raw": "((s) => s.raw[0].length)`é`",
  "regex": `["ação".replace(/ç/, "c"), /^é+$/.test("ééé")]`, "regex, a class": `"aáàb".replace(/[áà]/g, "-")`, "regex, a range": `"xéy".match(/[à-ü]/)?.index`, "regex with i": `/É/i.test("é")`, "regex, emoji without u": `/👍/.test("a👍")`, "regex, emoji class without u": `"👍".replace(/[👍]/g, "-")`, "regex, emoji with u": `"a👍b".replace(/👍+/u, "-")`, "regex, emoji class with u": `"👍👎".replace(/[👍👎]/gu, "-")`, "regex, emoji range with u": `/^[😀-😎]$/u.test("😃")`, "regex, emoji with v": `/^[👍👎]$/v.test("👎")`, "regex, a backslash before the letter": `/${B}é/.test("é")`, "regex, .source": `/é/.source`, "regex, a group's name": `"x".match(/(?<nação>x)/).groups.nação`, "regex, a group's name with u": `"x".match(/(?<nação>x)/u).groups.nação`,
  "identifier": `(() => { const ação = 1, 名 = 2; return ação + 名; })()`, "identifier, a property": `({ ação: 1 }).ação + ({ "ação": 2 })["ação"]`, "identifier outside the BMP": `(() => { const 𝒳 = 3; return 𝒳; })()`, "class and private names": `(() => { class Ação { #não = 4; get v() { return this.#não; } } return new Ação().v + Ação.name; })()`, "object keys, order": `Object.keys({ é: 1, a: 2, "ç": 3 })`,
  "a function's own text": `(function é() { return 1; }).toString()`, "a comment": `/* não */ 1`, "a space that is not ASCII between tokens": `1\u00a0+ 2`, "JSON inside a string": `JSON.parse('{"é":"ç"}')`,
};
const D = "/tmp/ascii"; let differs = 0, n = 0;
async function runs(code: string): Promise<string> {
  const d = `${D}/${++n}`; mkdirSync(d, { recursive: true }); writeFileSync(d + "/app.js", `export default { async fetch() { const v = ${code}; return Response.json({ v }); } };`);
  writeFileSync(d + "/c.capnp", `using Workerd = import "/workerd/workerd.capnp";\nconst config :Workerd.Config = ( services = [ (name = "app", worker = .app) ], sockets = [ (name = "http", address = "unix:${d}/s", http = (), service = "app") ] );\nconst app :Workerd.Worker = ( modules = [ (name = "app.js", esModule = embed "app.js") ], compatibilityDate = "2026-11-01" );\n`);
  const p = Bun.spawn(["/t/bin/cage", "--best", "--more", ...LIBS, "--rx", W, "--rf", "/dev/urandom", "--ro", "/etc/ssl", "--rw", d, "--seccomp", "strict", "--", W, "serve", d + "/c.capnp"], { stdout: "ignore", stderr: "pipe", env: {} }), err = new Response(p.stderr).text(); let out = "";
  for (let i = 0; i < 400 && !out && p.exitCode === null; i++) { await sleep(10); out = await fetch("http://app/", { unix: d + "/s" } as RequestInit).then((r) => r.text(), () => ""); }
  p.kill("SIGKILL"); const e = await err; return out || "no start: " + (e.match(/(SyntaxError[^\n]*)/)?.[1] ?? e.slice(0, 160));
}
rmSync(D, { recursive: true, force: true });
for (const [name, code] of Object.entries(CASES)) { const as = await runs(code), o: Record<string, string> = {}; for (const [f, to] of Object.entries(FORMS)) { const e = to(code); if (/[^\x00-\x7f]/.test(e)) throw new Error("not ASCII: " + name); const r = await runs(e); o[f] = r === as ? "same" : "DIFFERS: " + r; if (r !== as) differs++; } raw({ what: "ascii", name, as, ...o }); }
for (const b of ["wa", "g12"]) {
  const s = readFileSync(`/t/bundles/${b}.js`, "utf8"), at = [...s.matchAll(/[^\x00-\x7f]+/g)], said = readFileSync(`/t/bundles/${b}-ascii.js`, "utf8");
  raw({ what: "ascii-bundle", bundle: b, places: at.length, afterABackslash: at.filter((m) => s[m.index - 1] === "\\").length, rawTags: (s.match(/String\.raw\s*`[^`]*[^\x00-\x7f]/g) ?? []).length, sameAsPlain: said === FORMS.plain(s), sameAsHeed: said === FORMS.heed(s), bytes: Buffer.byteLength(s), bytesAscii: said.length, where: at.slice(0, 20).map((m) => s.slice(Math.max(0, m.index - 24), m.index + 8).replace(/\s+/g, " ")) });
}
raw({ what: "ascii-all", cases: Object.keys(CASES).length, differs }); console.log("DONE"); process.exit(0);
