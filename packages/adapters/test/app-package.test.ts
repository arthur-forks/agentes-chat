/** The Authoring package (ADR 0403 §2): what an app's code is written with goes out under the MIT License. */
import { expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const PACKAGE = join(import.meta.dir, "../../app");
const read = (file: string) => readFileSync(join(PACKAGE, file), "utf8");

test("the Authoring package ships under the MIT License, and takes nothing from the rest of the product", () => {
  const manifest = JSON.parse(read("package.json"));
  expect(manifest.license).toBe("MIT");
  expect(read("LICENSE")).toBe(readFileSync(join(PACKAGE, "../setup/LICENSE"), "utf8"));
  expect(manifest.files.sort()).toEqual(["LICENSE", "README.md", "skills", "src"]);
  expect(Object.keys(manifest.dependencies)).toEqual(["zod"]);
  for (const file of readdirSync(join(PACKAGE, "src"), { recursive: true }) as string[]) {
    if (!/\.[jt]s$/.test(file)) continue;
    const named = [...read(`src/${file}`).matchAll(/(?:from|import|import\()\s*"([^"]+)"/g)].map(([, from]) => from);
    // An app's own imports are in the examples of the comments, by the package's own name.
    const outside = named.filter(
      (from) => !/^(zod|cloudflare:workers|node:\w+|@agenteschat\/app)$|^\.\.?\/[\w./-]+$/.test(from ?? ""),
    );
    expect([file, outside]).toEqual([file, []]);
  }
});
