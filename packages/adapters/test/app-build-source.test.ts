/** What a source is refused for before anything of it is built, and what the npm mirror refuses (ADR 0403 §7, §8, §14). */
import { expect, test } from "bun:test";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkDeclaration } from "../src/app-sandbox/build/declaration";
import { NpmMirror } from "../src/app-sandbox/build/npm";
import { askedPackages, readInstalled } from "../src/app-sandbox/build/packages";
import { sourceProblems } from "../src/app-sandbox/build/source";
import { appTypes, TypesTooLarge } from "../src/app-sandbox/build/types";
import { hostOf, hostTakesIn } from "../src/app-sandbox/hosts";
import { npmRegistry } from "./npm-registry";

const MiB = 1024 * 1024;
const file = (path: string, data: string | number = "") => ({
  path,
  data: typeof data === "number" ? new Uint8Array(data) : new TextEncoder().encode(data),
});
const problems = (...files: ReturnType<typeof file>[]) =>
  sourceProblems([file("index.ts"), ...files]).map(({ kind, limit, file: at, line, text }) => ({
    what: limit ?? kind,
    at,
    line,
    text,
  }));

test("each limit on a source is named, with what the source has", () => {
  const many = Array.from({ length: 4096 }, (_, i) => file(`notes/${i}.md`));
  expect(problems(...many)).toMatchObject([{ what: "source_files", text: expect.stringContaining("4097 files") }]);
  const pictures = Array.from({ length: 9 }, (_, i) => file(`${i}.png`, 1_999_999));
  expect(problems(...pictures)).toMatchObject([{ what: "source_bytes", text: expect.stringContaining("17.2 MiB") }]);
  const typed = Array.from({ length: 3 }, (_, i) => file(`${i}.ts`, 1.5 * MiB));
  expect(problems(...typed)).toMatchObject([{ what: "typescript_bytes", text: expect.stringContaining("4.5 MiB") }]);
  expect(problems(file("rows.json", 2_000_001))).toMatchObject([{ what: "file_bytes", at: "rows.json" }]);
  expect(problems(...many.slice(2), file("rows.json", 2_000_000))).toEqual([]);
});

test("a path that some computer can't hold is refused, and why", () => {
  for (const path of [
    ...["../index.ts", "/etc/hosts", "a//b.ts", "a/./b.ts", "a\\b.ts", "a:b.ts", "a\nb.ts", "what?.ts"],
    ...["con", "lib/NUL.txt", "com1.ts", "ends.", "ends ", "node_modules/x/index.js", "e\u0301.ts", "x".repeat(256)],
  ])
    expect(problems(file(path)).map(({ what, at }) => [what, at])).toEqual([["path", path]]);
  expect(problems(file("Ação/日本.ts"), file("lib/console.ts"), file("..a"))).toEqual([]);
});

test("two paths that capital letters alone tell apart are refused, a folder's too", () => {
  const clash = (...paths: string[]) => problems(...paths.map((path) => file(path))).map(({ text }) => text);
  expect(clash("lib/a.ts", "Lib/b.ts")).toEqual([
    "Lib/b.ts and lib are one path on some computers: capital letters alone tell no two apart.",
  ]);
  expect(clash("lib/a.ts", "lib/A.ts")).toHaveLength(1);
  expect(clash("lib", "lib/a.ts")).toHaveLength(1);
  expect(clash("lib/a.ts", "lib/b.ts")).toEqual([]);
});

test("what hides mistakes from the compiler is refused by its line", () => {
  expect(problems(file("lib/a.ts", "const a = 1;\n// @ts-nocheck\n"), file("lib/b.d.ts"))).toMatchObject([
    { what: "types", at: "lib/a.ts", line: 2 },
    { what: "types", at: "lib/b.d.ts" },
  ]);
  expect(sourceProblems([file("page.tsx")])).toMatchObject([{ kind: "source" }]);
});

test("a package that is not the registry's is refused by its name", () => {
  const asks = (dependencies: object, lockfile?: string) => {
    const answer = askedPackages(JSON.stringify({ dependencies }), lockfile);
    return "problems" in answer ? answer.problems.map(({ text }) => text).join("\n") : answer.asked;
  };
  for (const from of [
    ...["https://example.com/a.tgz", "git+ssh://git@example.com/a.git", "github:someone/a", "someone/a"],
    ...["file:../a", "link:../a", "workspace:*", "npm:a@https://example.com/a.tgz", 1],
  ])
    expect(asks({ a: from })).toContain("asks for a from");
  for (const from of ["1.0.0", "^1.2.3 || ~2.0.0-beta.1", "latest", "*", "npm:@scope/b@^1.0.0"])
    expect(asks({ a: from })).toMatchObject({ lockfile: null });

  const lock = (entry: unknown[]) => JSON.stringify({ lockfileVersion: 1, packages: { a: entry } });
  expect(asks({ a: "1.0.0" }, lock(["a@1.0.0", "", {}, "sha512-x"]))).toMatchObject({ lockfile: expect.any(String) });
  for (const entry of [
    ["a@1.0.0", "https://example.com/a.tgz", {}, "sha512-x"],
    ["a@github:someone/a#1a2b", {}, "someone-a-1a2b"],
    ["a@file:../a", {}],
  ])
    expect(asks({ a: "1.0.0" }, lock(entry))).toContain("from somewhere else than the npm registry");
  expect(asks({ a: "1.0.0" }, lock(["a@1.0.0", "", {}, "sha1-x"]))).toContain("no sha512 hash for a");
});

test("the mirror gives an install the registry's own files and nothing else, up to their limits", async () => {
  const zeros = "\0".repeat(300 * MiB);
  const registry = await npmRegistry([
    { name: "small" },
    { name: "one", files: { zeros } },
    { name: "two", files: { zeros } },
  ]);
  try {
    const mirror = new NpmMirror(registry.url.replace(/\/$/, ""), new AbortController().signal);
    const status = async (path: string) => (await mirror.answer(path, "http://here/", null)).status;
    const versions = await (await mirror.answer("small", "http://here/", null)).text();
    expect(versions).toContain('"tarball":"http://here/small/-/small-1.0.0.tgz"');
    for (const path of ["", "-/user/someone", "small/-/../../secret", "small/package.json", "@scope/none", "none"])
      expect([path, await status(path)]).toEqual([path, 404]);
    expect(await status("small/-/small-1.0.0.tgz")).toBe(200);
    expect(await status("one/-/one-1.0.0.tgz")).toBe(200);
    expect(mirror.problem).toBeNull();
    expect(await status("two/-/two-1.0.0.tgz")).toBe(403);
    expect(mirror.problem).toMatchObject({ kind: "limit", limit: "packages_bytes" });
    expect(mirror.packages.map(({ name }) => name)).toEqual(["small/-/small-1.0.0.tgz", "one/-/one-1.0.0.tgz"]);
  } finally {
    await registry.stop();
  }
}, 20_000);

test("a package that can't be unpacked is refused, for nothing of it was counted", async () => {
  const whole = await new Bun.Archive({ "package/a.js": "x".repeat(MiB) }, { compress: "gzip" }).bytes();
  const registry = Bun.serve({ port: 0, fetch: () => new Response(whole.slice(0, -20)) });
  try {
    const mirror = new NpmMirror(`http://127.0.0.1:${registry.port}`, new AbortController().signal);
    expect((await mirror.answer("cut/-/cut-1.0.0.tgz", "http://here/", null)).status).toBe(403);
    expect(mirror.problem).toMatchObject({ kind: "packages", text: expect.stringContaining("cut/-/cut-1.0.0.tgz") });
    expect(mirror.packages).toEqual([]);
  } finally {
    await registry.stop(true);
  }
});

test("a link that an install leaves in a file's place is not followed", async () => {
  const dir = mkdtempSync(join(tmpdir(), "agentes-install-"));
  try {
    writeFileSync(join(dir, "secret"), "the supervisor's own");
    symlinkSync("secret", join(dir, "bun.lock"));
    expect(await readInstalled(join(dir, "secret"))).toBe("the supervisor's own");
    expect(readInstalled(join(dir, "bun.lock"))).rejects.toThrow("is no file");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("a small schema that comes to types without end is stopped, and not written out", () => {
  const typesOf = (input: Record<string, unknown>) => {
    const tool = {
      path: ["run"],
      kind: "read",
      description: "Runs",
      input,
      output: null,
      approval: null,
      agents: true,
    };
    const none = { needs: {}, accounts: {}, hosts: [], durable: {}, schedules: {}, webhooks: {}, listeners: {} };
    const app = { name: "One", description: "Runs", language: "en", mark: null, messages: [], takenBack: false };
    const checked = checkDeclaration({ ...app, ...none, tools: [tool] });
    if ("problems" in checked) throw new Error(JSON.stringify(checked.problems));
    return appTypes(checked.declaration).code;
  };
  let twice: Record<string, unknown> = { type: "string" };
  for (let i = 0; i < 40; i++) twice = { type: ["array", "array"], items: twice };
  expect(typesOf(twice)).toContain(`${"(".repeat(40)}string${")[]".repeat(40)}`);

  const $defs: Record<string, unknown> = { last: { type: "string" } };
  const names = Array.from({ length: 5000 }, (_, i) => `n${i}`);
  $defs.wide = { type: "object", properties: Object.fromEntries(names.map((name) => [name, { type: "string" }])) };
  // Each name is another way to the same wide type.
  for (const name of names) $defs[name] = { type: "array", items: $defs.wide };
  const all = { type: "object", properties: Object.fromEntries(names.map((n) => [n, { $ref: `#/$defs/${n}` }])) };
  expect(() => typesOf({ ...all, $defs })).toThrow(TypesTooLarge);
});

/** What a Declaration's hosts come to, or what the build says of them. */
const hostsOf = (...hosts: unknown[]) => {
  const none = { needs: {}, accounts: {}, tools: [], durable: {}, schedules: {}, webhooks: {}, listeners: {} };
  const app = { name: "One", description: "Runs", language: "en", mark: null, messages: [], takenBack: false };
  const checked = checkDeclaration({ ...app, ...none, hosts });
  return "problems" in checked ? checked.problems.map(({ text }) => text) : checked.declaration.hosts;
};

test("an outside host is kept in one form, however the source writes it", () => {
  expect(hostsOf("API.Example.com:443", "*.example.com", "api.example.com:8443", { publicWeb: true })).toEqual([
    "api.example.com",
    "*.example.com",
    "api.example.com:8443",
    { publicWeb: true },
  ]);
  expect(hostsOf({ host: "Search.example.com.", postReads: true })).toEqual([
    { host: "search.example.com", postReads: true },
  ]);
  // As DNS has it: a letter that only looks like another is seen for what it is.
  expect(hostsOf("exаmple.com")).toEqual(["xn--exmple-4nf.com"]);
});

test("what names no host, or anybody's, is refused with what to write", () => {
  for (const [given, words] of [
    ["https://api.example.com", "no https://"],
    ["api.example.com/v1", "no path"],
    ["ana:secret@example.com", "is no host"],
    ["", "is no host"],
    ["*", "is no host"],
    ["api.*.com", "is no host"],
    ["*.*.example.com", "is no host"],
    ["api.example.com:99999", "is no host"],
    ["192.0.2.7", "is an IP address"],
    ["127.1", "is an IP address"],
    ["[2001:db8::1]", "is an IP address"],
    ["*.com", "publicWeb()"],
    ["*.co.uk", "publicWeb()"],
    ["*.github.io", "publicWeb()"],
  ] as const)
    expect([given, hostsOf(given)]).toEqual([given, [expect.stringContaining(words)]]);
  expect(hostsOf("example.com", { host: "example.com:443" })).toEqual([
    expect.stringContaining("example.com is there twice"),
  ]);
  expect(hostsOf(...Array.from({ length: 101 }, (_, i) => `h${i}.example.com`))).toEqual([
    "The app declares 101 outside hosts. An app may have 100.",
  ]);
});

test("a host takes in the one it names, and one label under a name with a star", () => {
  for (const [host, address, takesIn] of [
    ["example.com", "https://example.com/a?b", true],
    ["example.com", "https://example.com:443/", true],
    ["example.com", "https://EXAMPLE.com./", true],
    ["example.com", "https://example.com:8443/", false],
    ["example.com:8443", "https://example.com:8443/", true],
    ["example.com", "https://api.example.com/", false],
    ["*.example.com", "https://api.example.com/", true],
    ["*.example.com", "https://example.com/", false],
    ["*.example.com", "https://a.b.example.com/", false],
    ["*.example.com", "https://evilexample.com/", false],
    ["*.example.com", "https://api.example.com:8443/", false],
    ["*.example.com:8443", "https://api.example.com:8443/", true],
  ] as const)
    expect([host, address, hostTakesIn(host, hostOf(new URL(address)))]).toEqual([host, address, takesIn]);
});

/** What a Declaration's schedules come to, or what the build says of them. */
const schedulesOf = (schedules: Record<string, unknown>) => {
  const none = { needs: {}, accounts: {}, tools: [], hosts: [], durable: {}, webhooks: {}, listeners: {} };
  const app = { name: "One", description: "Runs", language: "en", mark: null, messages: [], takenBack: false };
  const checked = checkDeclaration({ ...app, ...none, schedules });
  return "problems" in checked ? checked.problems.map(({ text }) => text) : checked.declaration.schedules;
};

test("a schedule's timing is kept in one form, and reading it again changes nothing", () => {
  const kept = {
    often: { every: 900_000 },
    daily: { every: 86_400_000 },
    nightly: { cron: "0 3 * * *", timezone: "America/Sao_Paulo" },
  };
  const written = {
    often: { every: "15 minutes" },
    daily: { every: "1 day" },
    nightly: { cron: " 0  3 * * * ", timezone: "america/sao_paulo" },
  };
  expect(schedulesOf(written)).toEqual(kept);
  expect(schedulesOf(kept)).toEqual(kept);
});

test("a schedule that would never fire, or too often, is refused with what to write", () => {
  const utc = "UTC";
  for (const [given, words] of [
    [{ every: "30 seconds" }, 'from "1 minute" to "365 days"'],
    [{ every: "400 days" }, 'from "1 minute" to "365 days"'],
    [{ every: "90.5 seconds" }, "whole seconds"],
    [{ every: "a while" }, "is no interval"],
    [{ every: 0 }, "is no interval"],
    [{ cron: "0 9 * * MON", timezone: utc }, "five fields of numbers"],
    [{ cron: "* * * * * *", timezone: utc }, "five fields of numbers"],
    [{ cron: "0 24 * * *", timezone: utc }, "out of range"],
    [{ cron: "0 0 31 2 *", timezone: utc }, "never comes"],
    [{ cron: "0 9 * * *", timezone: "Brasilia" }, "is no time zone"],
    [{ cron: "0 9 * * *", timezone: "+03:00" }, "is no time zone"],
  ] as const) {
    const [said, ...more] = schedulesOf({ nightly: given }) as string[];
    expect(more).toEqual([]);
    expect(said).toStartWith("schedules.nightly");
    expect(said).toContain(words);
  }
  const many = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`s${i}`, { every: "1 hour" }]));
  expect(Object.keys(schedulesOf(many(50)))).toHaveLength(50);
  expect(schedulesOf(many(51))).toEqual(["The app declares 51 schedules. An app may have 50."]);
});
