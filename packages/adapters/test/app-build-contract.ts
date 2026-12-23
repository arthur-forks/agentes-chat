/**
 * What the server may count on from `AppSandbox.build` (ADR 0403 §7), whoever makes the build: the fake in the ordinary
 * suite and the real service in CI's `app-sandbox` job, as with `app-sandbox-contract.ts`.
 */
import { describe, expect, test } from "bun:test";
import type { AppBuildAnswer, AppCaller, AppSandbox, BuiltApp } from "../src/app-sandbox";
import { AppRefusal } from "../src/app-sandbox";
import type { StandInPackage } from "./npm-registry";

const MiB = 1024 * 1024;
/** The packages the registry of these tests has. */
export const PACKAGES: StandInPackage[] = [
  {
    name: "left",
    files: { "index.js": 'exports.left = (text) => require("right").pad(text);' },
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
  const build = (files: Record<string, string>, orgId = "org-1") => sandbox().build({ orgId, files: source(files) });
  const call = async ({ program }: BuiltApp, tool: string, input: unknown = {}) => {
    const id = `built-${process.pid}-${++versions}`;
    const caller: AppCaller = { via: "agent" };
    const answer = await sandbox().call({
      version: { id, appId: id, orgId: "org-1" },
      program: () => program,
      kind: "tool",
      name: tool,
      input,
      caller,
      ask: () => {
        throw new AppRefusal({ code: "host_not_approved", retryable: false });
      },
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
      expect(await call(app, "guarded", { n: 2 })).toMatchObject({ code: "failed" });
      expect(await call(app, "through", { n: 2 })).toMatchObject({ code: "failed" });
      expect(await call(app, "closes")).toEqual({
        code: "app_error",
        appCode: "window_closed",
        message: "The 24-hour window closed",
        retryable: false,
        logs: [],
      });
    });

    test("a build given up throws its reason", async () => {
      const signal = AbortSignal.timeout(50);
      expect(sandbox().build({ orgId: "org-1", files: source(APP), signal })).rejects.toThrow("timed out");
    });
  });
}
