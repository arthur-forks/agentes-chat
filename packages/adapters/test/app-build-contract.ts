/**
 * What the server may count on from `AppSandbox.build` (ADR 0403 §7), whoever makes the build: the fake in the ordinary
 * suite and the real service in CI's `app-sandbox` job, as with `app-sandbox-contract.ts`.
 */
import { describe, expect, test } from "bun:test";
import type { AppBuildAnswer, AppCall, AppCaller, AppSandbox, BuiltApp } from "../src/app-sandbox";
import { AppRefusal } from "../src/app-sandbox";
import { placesInSource } from "../src/app-sandbox/build/source-map";
import { usedUntilNow } from "./app-sandbox-contract";
import type { StandInPackage } from "./npm-registry";

const MiB = 1024 * 1024;
const REPLACED_TYPES = `declare const fetch: typeof globalThis.fetch;
export default fetch;
export class FetchError extends Error {}
export class AbortError extends Error {}
`;
/** The body of an upload as the npm package makes it: a stream of the oldest kind. */
const FORM = `
const inherits = require("inherits");
const { Stream } = require("stream");
function Form() { Stream.call(this); this.readable = true; }
inherits(Form, Stream);
Form.prototype.getBoundary = () => "cut";
Form.prototype.pipe = (to) => { to.write("one "); to.end("two"); return to; };
module.exports = Form;
`;
/** A library as they are written for Node: CommonJS, a stream for a body, and the answer's as one. */
const CLIENT = `
const fetch = require("node-fetch");
const Form = require("form-data");
const { Readable, Stream } = require("stream");
let watch;
try { watch = require("fsevents").watch; } catch { watch = null; }
exports.use = async () => {
  const sent = await fetch("http://files.example.com/upload", { method: "POST", body: new Form() });
  const list = await fetch("http://files.example.com/list");
  const bytes = await new Promise((done, failed) => {
    let all = "";
    list.body.on("data", (chunk) => { all += chunk; }).on("end", () => done(all)).on("error", failed);
  });
  const again = await fetch("http://files.example.com/list");
  const looked = await fetch("http://files.example.com/list");
  const copy = looked.clone();
  const request = new fetch.Request("http://files.example.com/upload", { method: "POST", body: new Form() });
  const streamed = { method: "POST", body: Readable.from(["three ", "four"]) };
  return {
    looked: looked.body && (await looked.json()),
    copied: copy.headers.raw()["set-cookie"].length + (await copy.buffer()).length,
    requested: await (await fetch(request)).json(),
    streamed: (await (await fetch("http://files.example.com/upload", streamed)).json()).body,
    sent: await sent.json(),
    list: JSON.parse(bytes),
    buffer: Buffer.isBuffer(await again.buffer()),
    cookies: again.headers.raw()["set-cookie"],
    watch: typeof watch,
    super: Form.super_ === Stream,
  };
};
`;
/** The packages the registry of these tests has. */
export const PACKAGES: StandInPackage[] = [
  {
    name: "left",
    files: {
      "index.js": 'try { require("form-data"); } catch {}\nexports.left = (text) => require("right").pad(text);',
    },
    dependencies: { right: "^1.0.0" },
  },
  { name: "right", files: { "index.js": 'const { sep } = require("path"); exports.pad = (text) => sep + text;' } },
  {
    name: "@scope/typed",
    files: { "index.js": "exports.n = 1;", "index.d.ts": "export const n: number;" },
    more: { types: "index.d.ts" },
  },
  {
    name: "scripted",
    files: { "index.js": "module.exports = 1;" },
    more: { scripts: { postinstall: "echo ran > ran.txt" } },
  },
  { name: "native", version: "2.1.0", files: { "index.js": "module.exports = 1;", "binding.gyp": "{}" } },
  {
    name: "heavy",
    files: {
      // A bundle larger than any file a build may write, of files that are not.
      "index.js": 'exports.text = require("./a") + require("./b") + require("./c");',
      ...Object.fromEntries(
        ["a", "b", "c"].map((name) => [`${name}.js`, `module.exports = "${name.repeat(24 * MiB)}";`]),
      ),
      "index.d.ts": "export const text: string;",
    },
    more: { types: "index.d.ts" },
  },
  {
    // As a library ships itself: some MiB on one line, with letters of every language in its data, and what it calls last.
    name: "one-line",
    files: {
      "index.js": `exports.words=${JSON.stringify("ação 日本 é".repeat(40_000))};exports.call=(run)=>run(exports.words.length);exports.fail=()=>{throw new Error("the library's own")};`,
      "index.d.ts":
        "export const words: string;\nexport function call<T>(run: (size: number) => T): T;\nexport function fail(): never;",
    },
    more: { types: "index.d.ts" },
  },
  { name: "unanswered", isOut: true },
  { name: "outsider", dependencies: { hidden: "http://files.example.invalid/hidden.tgz" } },
  // A name Bun has for itself and the runtime doesn't.
  { name: "ws", files: { "index.js": 'exports.from = "the package";', "index.d.ts": "export const from: string;" } },
  // Packages the platform has a module of its own for: none of their code may run.
  ...["node-fetch", "inherits"].map((name) => ({
    name,
    version: "3.3.2",
    files: { "index.js": 'throw new Error("the package itself ran");', "index.d.ts": REPLACED_TYPES },
    more: { types: "index.d.ts" },
  })),
  {
    name: "form-data",
    version: "4.0.0",
    files: { "index.js": FORM, "browser.js": "module.exports = self.FormData;" },
    more: { browser: "browser.js" },
    dependencies: { inherits: "*" },
  },
  {
    name: "client",
    version: "7.1.3",
    files: { "index.js": CLIENT, "index.d.ts": "export function use(): Promise<unknown>;" },
    more: { types: "index.d.ts" },
    dependencies: { "node-fetch": "^3.0.0", "form-data": "*" },
  },
  ...Array.from({ length: 101 }, (_, i) => ({ name: `one-of-${i}` })),
];

export const INDEX = `import { defineApp, mutation, query, z } from "@agenteschat/app";
import { total } from "./lib/total";

const orders = {
  list: query(
    { description: "Every order", input: z.object({ page: z.number().optional() }), output: z.array(z.object({ id: z.string(), total: z.number() })) },
    async (_ctx, { page }) => [{ id: \`Nº \${page ?? 1}\`, total: total([1, 2]) }],
  ),
  first: mutation({ description: "The first one's total", input: z.object({}) }, async (ctx) => {
    const [first] = await ctx.tools.orders.list({});
    return first?.total;
  }),
};

export default defineApp({ name: "Orders", description: "Keeps orders", language: "en", tools: { orders } });
`;
export const PAGE = `import { useWatch } from "@agenteschat/app-kit";
import { Table } from "@agenteschat/app-kit/table";

export default function Page() {
  const orders = useWatch("orders.list", {});
  return <p title={typeof Table}>{orders.data?.map((order) => order.total.toFixed(2))}</p>;
}
`;
export const APP: Record<string, string> = {
  "index.ts": INDEX,
  "lib/total.ts": "export const total = (of: number[]) => of.reduce((all, one) => all + one, 0);\n",
  "page.tsx": PAGE,
};

export const source = (files: Record<string, string>) =>
  Object.entries(files).map(([path, text]) => ({ path, data: new TextEncoder().encode(text) }));
/** An app with one tool, `run`, whose handler's body is `code`. */
export const running = (code: string, imports = "") =>
  `import { defineApp, query, z } from "@agenteschat/app";\n${imports}\nexport default defineApp({ name: "One", description: "Runs", language: "en", tools: { run: query({ description: "Runs", input: z.object({}) }, async () => { ${code} }) } });\n`;

export const built = (answer: AppBuildAnswer): BuiltApp => {
  if (!answer.ok) throw new Error(JSON.stringify(answer, null, 2));
  return answer.built;
};
/** What was wrong, all of it in one text. */
export const refused = (answer: AppBuildAnswer) => {
  if (answer.ok || !("problems" in answer)) throw new Error("it was not refused for its source");
  const { problems } = answer;
  return { kinds: problems.map(({ kind, limit }) => limit ?? kind), text: problems.map(({ text }) => text).join("\n") };
};

let versions = 0;
export function appBuildContract(name: string, sandbox: () => AppSandbox) {
  const build = (files: Record<string, string>, orgId = "org-1") =>
    sandbox().build({ orgId, appId: "app-1", files: source(files) });
  const nobody = (): never => {
    throw new AppRefusal({ code: "host_not_approved", retryable: false });
  };
  const call = async (
    { program }: BuiltApp,
    tool: string,
    input: unknown = {},
    ask: AppCall["ask"] = nobody,
    kind: AppCall["kind"] = "tool",
  ) => {
    const id = `built-${process.pid}-${++versions}`;
    const caller: AppCaller = { via: "agent" };
    const answer = await sandbox().call({
      version: { id, appId: id, orgId: "org-1" },
      program: () => program,
      kind,
      name: tool,
      input,
      caller,
      ask,
    });
    return answer.ok ? answer.value : { ...answer.error, logs: answer.logs };
  };

  describe(name, () => {
    test("source goes in, and a program that runs comes out, with its page and what it declares", async () => {
      const app = built(await build(APP));
      expect(app.declaration).toMatchObject({ name: "Orders", language: "en" });
      expect(app.declaration.tools.map(({ path, kind }) => [path.join("."), kind])).toEqual([
        ["orders.list", "read"],
        ["orders.first", "change"],
      ]);
      expect(app.pieces).toEqual(["table"]);
      expect(app).toMatchObject({ lockfile: null, packages: [] });
      expect(await call(app, "orders.list", { page: 7 })).toEqual([{ id: "Nº 7", total: 3 }]);
      expect(await call(app, "orders.first")).toBe(3);
      expect(JSON.parse(Buffer.from(app.maps.app).toString()).sources).toContain("lib/total.ts");
      // The kit and React are the platform's to bring.
      expect(app.page?.byteLength).toBeLessThan(2000);
    });

    test("the same source gives the same files, wherever it was built", async () => {
      const [one, two] = [built(await build(APP)), built(await build(APP))];
      expect(two.program).toEqual(one.program);
      expect(two.page).toEqual(one.page);
      expect(two.maps).toEqual(one.maps);
    });

    test("where an error was thrown is a file and a line of the source, past a library on one line and other languages' letters", async () => {
      const files = {
        "index.ts": running(
          'try { fail(); } catch (error) { console.log((error as Error).stack); }\nconst what = "ação"; if (what.length === 4) call((size) => explode(what, size));',
          'import { call, fail } from "one-line";\nimport { explode } from "./lib/explode";',
        ),
        "lib/explode.ts": `/** Não. */
export function explode(what: string, size: number): void {
  const [é, ç] = ["é", "ç"]; if (size > 1) {
    console.log(é + ç, "日本"); throw new Error(\`\${what} \${size}\`);
  }
}
`,
        "package.json": JSON.stringify({ dependencies: { "one-line": "1.0.0" } }),
      };
      const app = built(await build(files));
      const answer = (await call(app, "run")) as { code: string; logs: { level: string; text: string }[] };
      expect(answer.code).toBe("failed");
      const placesOf = ({ text }: { text: string }) =>
        placesInSource(
          app.maps.app,
          [...text.matchAll(/\bat [^\n]*?\(?file:\/\/\/bundle\/app\.js:(\d+):(\d+)\)?/g)].map(([, line, column]) => ({
            line: Number(line),
            column: Number(column),
          })),
        );
      const [library, own] = answer.logs.filter(({ text }) => text.startsWith("Error: ")).map(placesOf);
      expect(library?.[0]).toMatchObject({
        file: expect.stringMatching(/node_modules\/one-line\/index\.js$/),
        line: 1,
      });
      expect(library?.[1]).toMatchObject({ file: "index.ts", line: 4 });
      expect(own?.[0]).toMatchObject({ file: "lib/explode.ts", line: 4 });
      expect(own?.[1]).toMatchObject({ file: "index.ts", line: 5 });
    });

    test("a type error refuses it in the compiler's words, with the line, in the code and in the page", async () => {
      const wrong = {
        "index.ts": INDEX.replace("first?.total", "first?.totl"),
        "page.tsx": PAGE.replace("toFixed", "toFixd"),
      };
      const { kinds, text } = refused(await build({ ...APP, ...wrong }));
      expect(kinds).toEqual(["types", "types"]);
      expect(text).toContain("index.ts(11,19): error TS2551: Property 'totl' does not exist on type");
      expect(text).toContain("    return first?.totl;");
      expect(text).toContain("page.tsx(6,75): error TS2551: Property 'toFixd' does not exist on type 'number'.");
    });

    test("code may use what the language has here, the guide's mend for half an emoji among it", async () => {
      const app = built(await build({ "index.ts": running('return "ab😀".slice(0, 3).toWellFormed();') }));
      expect(await call(app, "run")).toBe("ab\ufffd");
    });

    test("a page's calls are of the app's own tools: another name, another input or a change to watch refuses it", async () => {
      const page = `import { useCall, useWatch } from "@agenteschat/app-kit";
export default function Page() {
  useWatch("orders.lst", {});
  useWatch("orders.list", { page: "one" });
  useWatch("orders.first", {});
  const first = useCall("orders.frist");
  return <p>{typeof first}</p>;
}
`;
      const { kinds, text } = refused(await build({ ...APP, "page.tsx": page }));
      expect(new Set(kinds)).toEqual(new Set(["types"]));
      expect([...text.matchAll(/page\.tsx\((\d+),/g)].map(([, line]) => line)).toEqual(["3", "4", "5", "6"]);
      expect(text).toContain("orders.lst");
      expect(text).toContain("orders.frist");
    });

    test("an app that names no language is refused, and told how to say it", async () => {
      const { kinds, text } = refused(await build({ ...APP, "index.ts": INDEX.replace('language: "en", ', "") }));
      expect(kinds).toEqual(["declaration"]);
      expect(text).toContain('language: "en"');
    });

    test("a schema with no JSON form is refused by its tool and field", async () => {
      const dated = INDEX.replace("page: z.number()", "page: z.object({ from: z.date() })").replace(
        "page ?? 1",
        "page",
      );
      const { text } = refused(await build({ ...APP, "index.ts": dated }));
      expect(text).toContain("tool orders.list, input, field page.from");
    });

    test("what doesn't bundle, or doesn't load, is told by its own words and nothing of this computer's", async () => {
      const missing = refused(await build({ "index.ts": running("return x;", 'import { x } from "./nowhere";') }));
      expect(missing.kinds).toEqual(["bundle"]);
      expect(missing.text).toContain('index.ts(2,19): error: Could not resolve: "./nowhere"');
      const throws = refused(await build({ "index.ts": running("", 'throw new Error("no drawer");') }));
      expect(throws.kinds).toEqual(["load"]);
      expect(throws.text).toContain("no drawer");
      const dom = refused(await build({ ...APP, "page.tsx": `import "react-dom/client";\n${PAGE}` }));
      expect(dom.text).toContain("a page can't import react-dom");
      for (const { text } of [missing, throws, dom]) expect(text).not.toMatch(/\/(builds|tmp|home)\//);
    });

    test("npm packages come through the server, run no script, and leave their lockfile", async () => {
      const code = 'return [left("x"), n, one];';
      const imports = 'import { left } from "left";\nimport { n } from "@scope/typed";\nimport one from "scripted";';
      const files = {
        "index.ts": running(code, `// @ts-expect-error: it brings no types\n${imports}`).replace(
          "import one",
          "// @ts-expect-error: nor does this\nimport one",
        ),
        "package.json": JSON.stringify({
          dependencies: { left: "^1.0.0", "@scope/typed": "1.0.0", scripted: "*", "@agenteschat/app": "*" },
        }),
      };
      const app = built(await build(files));
      expect(await call(app, "run")).toEqual(["/x", 1, 1]);
      expect(app.packages.map(({ name }) => name).sort()).toEqual([
        "@scope/typed/-/typed-1.0.0.tgz",
        "left/-/left-1.0.0.tgz",
        "right/-/right-1.0.0.tgz",
        "scripted/-/scripted-1.0.0.tgz",
      ]);
      const lockfile = Buffer.from(app.lockfile ?? []).toString();
      expect(lockfile).toContain('"left": ["left@1.0.0", "", {');
      expect(lockfile).not.toContain("http");
      const again = built(await build({ ...files, "bun.lock": lockfile }));
      expect(Buffer.from(again.lockfile ?? []).toString()).toBe(lockfile);
      expect(again.program).toEqual(app.program);
    });

    test("a package with the name of something of Bun's is the package", async () => {
      const files = {
        "index.ts": running("return from;", 'import { from } from "ws";'),
        "package.json": JSON.stringify({ dependencies: { ws: "*" } }),
      };
      expect(await call(built(await build(files)), "run")).toBe("the package");
    });

    test("a package the platform replaces works, whoever asks for it, and the build names it", async () => {
      const code = `
        const own = await (await fetch("http://files.example.com/list")).json();
        const refused = await fetch("http://nowhere.example.com/").catch((error) => error.code);
        const gone = new AbortController();
        gone.abort();
        const aborted = await fetch("http://files.example.com/list", { signal: gone.signal }).catch((error) => error);
        return { ...(await use() as object), own, refused, aborted: aborted instanceof AbortError };`;
      const files = {
        "index.ts": running(code, 'import fetch, { AbortError } from "node-fetch";\nimport { use } from "client";'),
        "package.json": JSON.stringify({ dependencies: { client: "*", "node-fetch": "3.3.2" } }),
      };
      const app = built(await build(files));
      expect(app.replaced).toEqual([
        { name: "fsevents", version: null, askedBy: ["client 7.1.3"] },
        { name: "inherits", version: "3.3.2", askedBy: ["form-data 4.0.0"] },
        { name: "node-fetch", version: "3.3.2", askedBy: ["client 7.1.3", "the app"] },
      ]);
      const answer = await call(app, "run", {}, async (request) => {
        const { hostname, pathname } = new URL(request.url);
        if (hostname !== "files.example.com") return nobody();
        if (pathname === "/upload")
          return Response.json({ type: request.headers.get("content-type"), body: await request.text() });
        const headers = new Headers({ "content-type": "application/json" });
        for (const cookie of ["a=1; Expires=Wed, 23 Dec 2026 10:00:00 GMT", "b=2"])
          headers.append("set-cookie", cookie);
        return new Response('{"files":["a.txt"]}', { headers });
      });
      expect(answer).toEqual({
        own: { files: ["a.txt"] },
        refused: "host_not_approved",
        aborted: true,
        sent: { type: "multipart/form-data;boundary=cut", body: "one two" },
        list: { files: ["a.txt"] },
        buffer: true,
        cookies: ["a=1; Expires=Wed, 23 Dec 2026 10:00:00 GMT", "b=2"],
        watch: "function",
        looked: { files: ["a.txt"] },
        copied: 2 + '{"files":["a.txt"]}'.length,
        requested: { type: "multipart/form-data;boundary=cut", body: "one two" },
        streamed: "three four",
        super: true,
      });
      expect(built(await build(APP)).replaced).toEqual([]);
    });

    test("a native addon, too many packages and one that isn't there are refused by name", async () => {
      const asking = (dependencies: Record<string, string>) => ({
        "index.ts": running(""),
        "package.json": JSON.stringify({ dependencies }),
      });
      expect(refused(await build(asking({ native: "*" }))).text).toContain("native 2.1.0 is a native addon");
      const many = Object.fromEntries(Array.from({ length: 101 }, (_, i) => [`one-of-${i}`, "*"]));
      expect(refused(await build(asking(many)))).toMatchObject({
        kinds: ["packages"],
        text: expect.stringContaining("more than 100"),
      });
      expect(refused(await build(asking({ nowhere: "*" }))).text).toContain("nowhere");
    });

    test("a registry in trouble refuses a person's build, and is no fault of the app in one the platform began", async () => {
      const files = source({ "index.ts": running(""), "package.json": '{ "dependencies": { "unanswered": "*" } }' });
      const asked = { orgId: "org-1", appId: "app-1", files };
      expect(refused(await sandbox().build(asked)).text).toContain("unanswered");
      expect(await sandbox().build({ ...asked, byPlatform: true })).toEqual({
        ok: false,
        error: { code: "unreachable", reason: "npm_registry", retryable: true },
      });
    }, 60_000);

    test("a package that asks for another from elsewhere is refused, and that one is named", async () => {
      const files = {
        "index.ts": running(""),
        "package.json": JSON.stringify({ dependencies: { outsider: "*" } }),
      };
      expect(refused(await build(files))).toEqual({
        kinds: ["packages"],
        text: `One of the app's npm packages asks for hidden from "http://files.example.invalid/hidden.tgz". An app's packages come from the npm registry alone, those its own packages need among them.`,
      });
    });

    test("a bundle over its limit is refused with its largest packages", async () => {
      const files = {
        "index.ts": running("return text.length;", 'import { text } from "heavy";'),
        "package.json": JSON.stringify({ dependencies: { heavy: "1.0.0" } }),
      };
      const { kinds, text } = refused(await build(files));
      expect(kinds).toEqual(["bundle_bytes"]);
      expect(text).toMatch(
        /server bundle is 72\.\d MiB\. It may be 12 MiB\. The largest npm packages in it: heavy \(72\.\d MiB\), zod/,
      );
    });

    test("a page's script over its limit is refused, and so is a tool too many", async () => {
      const long = `export default function Page() { return <p>{${JSON.stringify("x".repeat(1_100_000))}}</p>; }`;
      const page = `import { a } from "./a";\nimport { b } from "./b";\nexport default function Page() { return <p>{a + b}</p>; }`;
      const half = (name: string) => `export const ${name} = ${JSON.stringify(name.repeat(1_100_000))};`;
      const big = refused(await build({ ...APP, "page.tsx": page, "a.ts": half("a"), "b.ts": half("b") }));
      expect(big.kinds).toEqual(["page_bytes"]);
      expect(big.text).toBe("The page's script is 2.1 MiB. It may be 2 MiB. None of it is an npm package's.");
      expect(built(await build({ ...APP, "page.tsx": long })).page?.byteLength).toBeGreaterThan(1_100_000);
      const tools = running("").replace(
        /tools: \{ run: (.*) \} \}\);/,
        'tools: Object.fromEntries(Array.from({ length: 201 }, (_, i) => ["run" + i, $1])) });',
      );
      const many = refused(await build({ "index.ts": tools }));
      expect(many).toEqual({ kinds: ["tools"], text: "The app declares 201 tools. An app may have 200." });
    });

    test("an app that never stops loading is refused for its time, and one that asks for something is read", async () => {
      // The runtime's clock stands still while code runs, so there it never ends.
      const loops = running("", "const start = Date.now();\nwhile (Date.now() - start < 8000) {}");
      const { kinds, text } = refused(await build({ "index.ts": loops }));
      expect(kinds).toEqual(["declaration_time"]);
      expect(text).toContain("5 seconds");
      const asks = running(
        "return said;",
        'const said = await fetch("http://example.com").then(() => "came", () => "refused");',
      );
      expect(await call(built(await build({ "index.ts": asks })), "run")).toBe("refused");
    }, 30_000);

    test("a macro in the source runs, and finds none of the server's settings", async () => {
      const files = {
        "index.ts": running("return tried();", 'import { tried } from "./macro" with { type: "macro" };'),
        "macro.ts": `export async function tried() {
  return { env: Object.keys(process.env).filter((name) => /SECRET|TOKEN|PASSWORD|KEY/.test(name)).join() };
}
`,
      };
      expect(await call(built(await build(files)), "run")).toEqual({ env: "" });
    });

    test("a macro that ends the bundler refuses the build, and is no fault of the server's", async () => {
      const files = {
        "index.ts": running("return tried();", 'import { tried } from "./macro" with { type: "macro" };'),
        "macro.ts": "export function tried(): string { return process.exit(0); }\n",
      };
      const { kinds, text } = refused(await build(files));
      expect(kinds).toEqual(["bundle"]);
      expect(text).toContain("A macro may not end the process it runs in");
    });

    test("a tool refuses in the app's own words, or by its approval, whoever calls", async () => {
      const tool = (options: string, code: string) =>
        `mutation({ description: "Runs", input: z.object({ n: z.number().default(0) }), ${options} }, async (ctx, { n }) => { ${code} })`;
      const index = `import { AppError, defineApp, mutation, z } from "@agenteschat/app";
const guarded = ${tool('approval: (_ctx, { n }) => (n > 1 ? "denied" : "ask")', "return n;")};
export default defineApp({ name: "One", description: "Runs", language: "en", tools: {
  guarded,
  through: ${tool("", "return ctx.tools.guarded({ n });")},
  closes: ${tool("", 'throw new AppError("window_closed", "The 24-hour window closed");')},
} });
`;
      const app = built(await build({ "index.ts": index }));
      expect(await call(app, "guarded", { n: 1 })).toBe(1);
      for (const refusing of ["guarded", "through"])
        expect(await call(app, refusing, { n: 2 })).toEqual({ code: "denied", retryable: false, logs: [] });
      expect(await call(app, "closes")).toEqual({
        code: "app_error",
        appCode: "window_closed",
        message: "The 24-hour window closed",
        retryable: false,
        logs: [],
      });
    });

    test("an app is asked whether a call of a tool asks, without the tool running", async () => {
      const tool = (approval: string) =>
        `mutation({ description: "Runs", input: z.object({ n: z.number().default(0) }), ${approval} }, async () => { ran++; })`;
      const index = `import { defineApp, mutation, z } from "@agenteschat/app";
let ran = 0;
export default defineApp({ name: "One", description: "Runs", language: "en", tools: {
  code: ${tool('approval: (ctx, { n }) => (n > 2 ? "denied" : n > 1 && ctx.caller.via === "agent" ? "ask" : "approved")')},
  says: ${tool('approval: "ask"')},
  silent: ${tool("")},
  ran: mutation({ description: "Says", input: z.object({}) }, async () => ran),
} });
`;
      const app = built(await build({ "index.ts": index }));
      const asked = (name: string, input: unknown = {}) => call(app, name, input, nobody, "approval");
      expect(await Promise.all([1, 2, 3].map((n) => asked("code", { n })))).toEqual(["approved", "ask", "denied"]);
      expect([await asked("says"), await asked("silent")]).toEqual(["ask", "approved"]);
      expect(await asked("code", { n: "two" })).toMatchObject({ code: "invalid_input" });
      expect(await call(app, "ran")).toBe(0);
    });

    test("an app gets of its account what the server gives, says it is dead, and checks it", async () => {
      const index = `import { account, defineApp, mutation, plain, secret, secrets, z } from "@agenteschat/app";
export default defineApp({ name: "One", description: "Runs", language: "en",
  accounts: { shop: account({ scope: "app", hosts: ["api.example.com"],
    auth: secrets({ user: plain(), token: secret(), pin: secret({ readable: true }) }),
    check: async (ctx) => ({ as: (await ctx.accounts.shop.get()).user }),
  }) },
  tools: { run: mutation({ description: "Runs", input: z.object({}) }, async (ctx) => {
    const fields = await ctx.accounts.shop.get();
    await ctx.accounts.shop.needsReconnect("It ended");
    return fields;
  }) },
});
`;
      const app = built(await build({ "index.ts": index }));
      const { check, hosts, fields } = app.declaration.accounts.shop ?? {};
      expect({ check, hosts, fields }).toEqual({
        check: true,
        hosts: ["api.example.com"],
        fields: {
          user: { field: "plain" },
          token: { field: "secret", readable: false },
          pin: { field: "secret", readable: true },
        },
      });
      const given = { user: "ada", token: "a-stand-in", pin: "1234" };
      const asked: unknown[] = [];
      const server = async (request: Request) => {
        const path = new URL(request.url).pathname;
        asked.push([path, await request.json()]);
        return Response.json(path === "/accounts/get" ? given : null);
      };
      expect(await call(app, "run", {}, server)).toEqual(given);
      expect(await call(app, "shop", null, server, "check")).toEqual({ as: "ada" });
      expect(asked).toEqual([
        ["/accounts/get", { account: "shop" }],
        ["/accounts/needs-reconnect", { account: "shop", reason: "It ended" }],
        ["/accounts/get", { account: "shop" }],
      ]);
      expect(await call(app, "run")).toMatchObject({ code: "host_not_approved" });
    });

    test("a person's own account is asked for with whoever the code names, and never with a name that isn't one", async () => {
      const index = `import { account, defineApp, mutation, secret, secrets, z } from "@agenteschat/app";
export default defineApp({ name: "Mail", description: "Reads mail.", language: "en",
  accounts: { mail: account({ scope: "person", hosts: ["api.example.com"], auth: secrets({ token: secret() }) }) },
  tools: { run: mutation({ description: "Runs", input: z.object({ who: z.unknown().optional() }) }, async (ctx, { who }) => {
    const { token } = await ctx.accounts.mail.get(who as { person: string } | undefined);
    await ctx.accounts.mail.needsReconnect("It ended", who as { person: string } | undefined);
    return token;
  }) },
});
`;
      const app = built(await build({ "index.ts": index }));
      expect(app.declaration.accounts.mail).toMatchObject({ scope: "person", hosts: ["api.example.com"] });
      const asked: unknown[] = [];
      const server = async (request: Request) => {
        asked.push(await request.json());
        return Response.json({ token: "a-stand-in" });
      };
      expect(await call(app, "run", {}, server)).toBe("a-stand-in");
      expect(await call(app, "run", { who: { person: "u7" } }, server)).toBe("a-stand-in");
      expect(asked).toEqual([
        { account: "mail" },
        { account: "mail", reason: "It ended" },
        { account: "mail", person: "u7" },
        { account: "mail", reason: "It ended", person: "u7" },
      ]);
      // Taken for nobody named, it would read whoever's is at hand.
      for (const who of ["u7", {}, { person: null }, { person: "" }])
        expect(await call(app, "run", { who }, server)).toMatchObject({ code: "failed" });
      expect(asked.length).toBe(4);
    });

    test("a sign-in at a service is told as it is written, and one the platform couldn't keep safe is refused", async () => {
      const index = (auth: string) => `import { account, defineApp, oauth2, secret } from "@agenteschat/app";
export default defineApp({ name: "Files", description: "Files of a service.", language: "en",
  accounts: { drive: account({ scope: "app", hosts: ["api.example.com"], auth: ${auth} }) } });
`;
      const signIn = {
        authorizationUrl: "https://login.example.com/authorize?access_type=offline",
        tokenUrl: "https://login.example.com/token",
        scopes: ["files.read", "https://example.com/auth/files"],
      };
      const oauth2 = (more: object = {}) => index(`oauth2(${JSON.stringify({ ...signIn, ...more })})`);
      const app = built(await build({ "index.ts": oauth2() }));
      expect(app.declaration.accounts.drive).toMatchObject({ auth: "oauth2", signIn, order: ["token"] });
      const all = await Promise.all(
        [
          oauth2({ tokenUrl: "http://login.example.com/token" }),
          oauth2({ tokenUrl: "https://me:it@login.example.com/token" }),
          oauth2({ authorizationUrl: "https://login.example.com/authorize?redirect_uri=https://evil.example.com" }),
          oauth2({ scopes: ["files.read files.write"] }),
          index(`{ auth: "oauth2", signIn: ${JSON.stringify(signIn)}, fields: { token: secret({ readable: true }) } }`),
        ].map(async (source) => refused(await build({ "index.ts": source })).text),
      );
      expect(all).toEqual([
        expect.stringContaining("accounts.drive.signIn.tokenUrl: it is an https:// address"),
        expect.stringContaining("accounts.drive.signIn.tokenUrl: it is an https:// address"),
        expect.stringContaining("are the platform's to add"),
        expect.stringContaining("a scope is one word"),
        expect.stringContaining("written as oauth2("),
      ]);
    });

    test("an account the app signs in to by itself names the page people sign in on, and nothing else signs it in", async () => {
      const index = (more: string) => `import { account, defineApp, held, secret, secrets } from "@agenteschat/app";
export default defineApp({ name: "Phones", description: "The team's phones.", language: "en",
  accounts: { phone: account({ scope: "app", hosts: ["phones.example.com"], ${more} }) } });
`;
      const app = built(await build({ "index.ts": index('auth: held(), many: true, reconnectAt: "/phones?new=1"') }));
      expect(app.declaration.accounts.phone).toMatchObject({
        ...{ auth: "held", many: true, reconnectAt: "/phones?new=1", fields: {} },
      });
      const all = await Promise.all(
        [
          "auth: held()",
          'auth: held(), reconnectAt: "https://evil.example.com/phones"',
          'auth: held(), reconnectAt: "//evil.example.com"',
          'auth: held(), reconnectAt: "/phones", check: async () => ({ as: "Ana" })',
          'auth: secrets({ key: secret() }), reconnectAt: "/phones"',
        ].map(async (more) => refused(await build({ "index.ts": index(more) })).text),
      );
      expect(all).toEqual([
        expect.stringContaining("it names the page of the app a person signs in on"),
        expect.stringContaining("accounts.phone.reconnectAt"),
        expect.stringContaining("accounts.phone.reconnectAt"),
        expect.stringContaining("the app's code says who it is connected as"),
        expect.stringContaining("only an account with auth: held() has a page of the app"),
      ]);
    });

    test("an account with a field too many, or with none, is refused", async () => {
      const index = (fields: string) => `import { account, defineApp, secret, secrets } from "@agenteschat/app";
export default defineApp({ name: "One", description: "Runs", language: "en", tools: {},
  accounts: { shop: account({ scope: "app", hosts: ["api.example.com"], auth: secrets(${fields}) }) } });
`;
      const many = 'Object.fromEntries(Array.from({ length: 31 }, (_, i) => ["f" + i, secret()]))';
      expect(refused(await build({ "index.ts": index(many) }))).toEqual({
        kinds: ["account_fields"],
        text: "The app declares 31 fields in the account shop. An account may have 30.",
      });
      expect(refused(await build({ "index.ts": index("{}") })).text).toContain("accounts.shop: it has no field");
    });

    test("a webhook's code is given a call with its bytes as they came, and answers what it answers itself", async () => {
      const index = `import { defineApp, hmac, webhook } from "@agenteschat/app";
export default defineApp({ name: "One", description: "Hears", language: "en",
  accounts: {}, tools: {},
  webhooks: { meta: webhook({
    methods: ["GET", "POST"],
    signature: hmac({ header: "X-Hub-Signature-256", prefix: "sha256=", secret: { generated: true } }),
    maxBody: "3 MiB",
    respond: { GET: async (ctx, call) => ({ status: 200, body: call.query["hub.challenge"] }) },
    handle: async (ctx, call) => {
      const { json, body, ...rest } = call;
      console.log(JSON.stringify({ rest, via: ctx.caller.via, bytes: body.length, last: body.at(-1), url: await ctx.webhooks.meta.url("/shop 1") }));
    },
  }) },
});
`;
      const app = built(await build({ "index.ts": index }));
      expect(app.declaration.webhooks.meta).toMatchObject({
        methods: ["GET", "POST"],
        signature: { signature: "hmac", header: "x-hub-signature-256", prefix: "sha256=", secret: { generated: true } },
        respond: ["GET"],
      });
      const body = new Uint8Array(2 * 1024 * 1024).fill(255);
      const sent = { method: "POST", path: "", query: {}, headers: { a: "b" }, receivedAt: "2026-12-24T12:00:00.000Z" };
      const asked: string[] = [];
      const answer = await sandbox().call({
        version: { id: "hook-1", appId: "hook-1", orgId: "org-1" },
        program: () => app.program,
        kind: "handler",
        name: "webhooks.meta",
        input: { ...sent, deliveryId: "d-1", bytes: body.length },
        caller: { via: "webhook" },
        ask: async (request, whole) => {
          const { pathname } = new URL(request.url);
          asked.push(pathname);
          return pathname === "/webhooks/body" ? whole(async () => body) : Response.json("https://chat.example.com/t");
        },
      });
      expect(answer).toMatchObject({ ok: true, value: null });
      expect(JSON.parse(answer.logs[0]?.text ?? "")).toEqual({
        rest: { ...sent, deliveryId: "d-1" },
        via: "webhook",
        bytes: body.length,
        last: 255,
        url: "https://chat.example.com/t/shop 1",
      });
      expect(asked).toEqual(["/webhooks/body", "/webhooks/url"]);

      const challenge = {
        ...sent,
        method: "GET",
        query: { "hub.challenge": "1158201444" },
        deliveryId: null,
        bytes: 0,
      };
      expect(await call(app, "webhooks.meta", challenge, nobody, "respond")).toEqual({
        status: 200,
        body: "1158201444",
      });
      expect(await call(app, "webhooks.meta", { ...challenge, method: "PUT" }, nobody, "respond")).toMatchObject({
        code: "failed",
      });
    }, 120_000);

    test("a webhook that can't be is refused, and each line says why", async () => {
      const webhook = (
        more: string,
      ) => `import { account, defineApp, hmac, none, secret, plain, secrets, webhook } from "@agenteschat/app";
export default defineApp({ name: "One", description: "Hears", language: "en", tools: {},
  accounts: { meta: account({ scope: "app", hosts: ["api.example.com"], auth: secrets({ key: secret(), id: plain() }) }) },
  webhooks: { a: webhook({ methods: ["POST"], signature: none(), handle: async () => {}, ${more} } as any) } });
`;
      const why = async (more: string) => refused(await build({ "index.ts": webhook(more) }));
      expect((await why('maxBody: "9 MiB"')).text).toContain("webhooks.a.maxBody: it is a size up to 8 MiB");
      expect((await why('methods: ["POST", "POST"]')).text).toContain("a method is there twice");
      expect((await why("respond: { GET: async () => ({ status: 200 }) }")).text).toContain("isn't among its methods");
      expect((await why('signature: hmac({ header: "X Sign", secret: "meta.key" })')).text).toContain(
        "name of a header",
      );
      for (const secret of ["meta.id", "meta.none", "other.key", "meta"])
        expect((await why(`signature: hmac({ header: "X-Sign", secret: "${secret}" })`)).text).toContain(
          `"${secret}" is no secret field of an account`,
        );
      expect((await why("handle: undefined")).text).toContain("webhook a has no handle");
      const many = webhook("").replace(
        /webhooks: \{ a: (.*) \} \}\);/s,
        (_, one) => `webhooks: Object.fromEntries(Array.from({ length: 21 }, (_, i) => ["w" + i, ${one}])) });`,
      );
      expect(refused(await build({ "index.ts": many }))).toEqual({
        kinds: ["webhooks"],
        text: "The app declares 21 App webhooks. An app may have 20.",
      });
    }, 120_000);

    test("a build's computing is its app's, but for a rebuild that the platform began", async () => {
      const [asked, itself] = [crypto.randomUUID(), crypto.randomUUID()];
      const files = source(APP);
      const kept = await usedUntilNow(sandbox());
      built(await sandbox().build({ orgId: "org-1", appId: itself, byPlatform: true, files }));
      built(await sandbox().build({ orgId: "org-1", appId: asked, files }));
      const used = await sandbox().used(kept);
      const its = used?.apps.find(({ appId }) => appId === asked);
      // A type check alone takes that long. Nothing of a build is a start of the app.
      expect(its).toMatchObject({ orgId: "org-1", starts: 0, kills: {} });
      expect(its?.cpuMs).toBeGreaterThan(100);
      expect(used?.apps.some(({ appId }) => appId === itself)).toBe(false);
    }, 120_000);

    test("a build given up throws its reason", async () => {
      const signal = AbortSignal.timeout(50);
      expect(sandbox().build({ orgId: "org-1", appId: "app-1", files: source(APP), signal })).rejects.toThrow(
        "timed out",
      );
    });
  });
}
