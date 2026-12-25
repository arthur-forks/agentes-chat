/** What comes back from the folder an app is edited in, which is as hostile as any source, and what an editor finds there. */
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";
import { APP } from "../../../../packages/adapters/test/app-build-contract";
import { codeOf, EXTRA, everything, onComputer, put, read } from "./app-folder-harness";

setDefaultTimeout(60_000);
const it = onComputer();

describe("what comes back from the folder is hostile", () => {
  const refusals: [string, (folder: string) => void, string][] = [
    ["a link", (folder) => symlinkSync("/etc/hostname", path.join(folder, "source/name.txt")), "name.txt"],
    ["a folder that is a link", (folder) => symlinkSync("/etc", path.join(folder, "source/etc")), "etc"],
    ["a name in another case", (folder) => put(folder, "source/INDEX.ts", "export {};\n"), "INDEX.ts"],
    ["a file too large", (folder) => put(folder, "source/big.txt", "x".repeat(2_100_000)), "big.txt"],
    [
      "ten thousand files",
      (folder) => {
        mkdirSync(path.join(folder, "source/many"));
        for (let i = 0; i < 10_000; i++) writeFileSync(path.join(folder, `source/many/${i}.ts`), "");
      },
      "more files",
    ],
    [
      "a key",
      (folder) => put(folder, "source/k.ts", `export const k = "sk-ant-api03-${"aB3x".repeat(24)}";\n`),
      "k.ts",
    ],
  ];
  test("what an app may not hold is refused as from the chat, and no Version is made", async () => {
    const { folder, submit } = await it.fetched();
    for (const [what, plant, said] of refusals) {
      plant(folder);
      const answer = await submit();
      expect([what, codeOf(answer)]).toEqual([what, "workspace_app.build_failed"]);
      expect([what, answer.content]).toEqual([what, expect.stringContaining(said)]);
      rmSync(path.join(folder, "source"), { recursive: true });
      for (const [file, text] of Object.entries(APP)) put(folder, `source/${file}`, text);
    }
    expect(await it.versions()).toEqual([1]);
  });

  test("node_modules and .git are no part of the source", async () => {
    const { ctx, app, folder, submit } = await it.fetched();
    put(folder, "source/node_modules/left-pad/index.js", "module.exports = 1;\n");
    put(folder, "source/.git/config", "[core]\n");
    put(folder, "source/lib/extra.ts", EXTRA);
    expect(codeOf(await submit())).toBe("done");
    const { content } = await it.call(ctx, "read_app", { app });
    expect(content).toContain("lib/extra.ts");
    expect(content).not.toContain("left-pad");
    expect(content).not.toContain(".git/");
  });

  test("a file that changes while the folder is read has nothing submitted", async () => {
    const { folder, submit } = await it.fetched();
    put(folder, "source/lib/extra.ts", EXTRA);
    it.runner.before = (request) => {
      if (request.op === "app.folder" && request.action === "read" && request.paths[0]?.startsWith("source/"))
        put(folder, "source/lib/extra.ts", "export const extra = 3;\n");
    };
    expect(codeOf(await submit())).toBe("workspace_app.folder_changed");
    expect(await it.versions()).toEqual([1]);
  });

  test("a marker that says another app, or nothing, is no base to submit from", async () => {
    const [orders, bills] = [await it.fetched(), await it.fetched("Bills")];
    put(orders.folder, "source/lib/extra.ts", EXTRA);
    for (const marker of [read(bills.folder, "reference/app.json"), "{", "[]"]) {
      put(orders.folder, "reference/app.json", marker);
      expect(codeOf(await orders.submit())).toBe("workspace_app.no_folder");
      expect(codeOf(await orders.fetch())).toBe("workspace_app.unsubmitted");
    }
    expect(read(orders.folder, "source/lib/extra.ts")).toBe(EXTRA);
  });
});

/** The project's own TypeScript over the folder, as an editor or the agent runs it. */
async function typeErrors(folder: string): Promise<string[]> {
  const tsc = path.resolve(import.meta.dir, "../../../../node_modules/.bin/tsc");
  const runs = ["code", "page", "rest"].map(async (part) => {
    const checked = Bun.spawn([tsc, "-p", path.join(folder, `tsconfig.${part}.json`), "--pretty", "false"], {
      ...{ cwd: folder, stdout: "pipe", stderr: "pipe" },
    });
    return `${await new Response(checked.stdout).text()}${await new Response(checked.stderr).text()}`;
  });
  return (await Promise.all(runs)).join("").split("\n").filter(Boolean);
}

test("an editor finds no error in a fetched app, and finds the one that is made", async () => {
  const root = new URL("../../../../docs/examples/second-brain/", import.meta.url).pathname;
  const files = Object.fromEntries(
    Object.entries(everything(root)).filter(([file]) => !file.includes("node_modules") && file !== "README.md"),
  );
  const { folder } = await it.fetched("Brain", files);
  expect(await typeErrors(folder)).toEqual([]);
  // What the build would refuse: a name that the page's text doesn't have, and a mistake in a file nothing imports.
  put(folder, "source/lib/alone.ts", "export const extra: number = 'one';\n");
  put(folder, "source/page/alone.tsx", "export const Alone = () => <p id={1}>x</p>;\n");
  const errors = await typeErrors(folder);
  expect(errors.filter((line) => line.includes("lib/alone.ts"))).not.toEqual([]);
  expect(errors.filter((line) => line.includes("page/alone.tsx"))).not.toEqual([]);
});
