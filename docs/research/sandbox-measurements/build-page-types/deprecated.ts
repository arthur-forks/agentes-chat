// Every use of a retired name, with what replaces it: the compiler's suggestions, read through its API, and the text
// after `@deprecated` read from the package's own types. Only names the two packages retired are reported: Zod's own
// deprecated names are counted apart. Usage: bun deprecated.ts
import { readFileSync, writeFileSync } from "node:fs";
import { Compiler, type Diag, place } from "./api.ts";
import { TSC, check, declarationIn, lay, writeTypes } from "./lib.ts";
/** The words after the tag, from the declaration the compiler points at. */
export function replacement(d: Diag): { from: string; words: string } | null {
  const at = d.relatedInformation?.find((r) => r.fileName); if (!at) return null;
  const words = readFileSync(at.fileName!, "utf8").slice(at.pos, at.end).replace(/^@deprecated\s*/, "").replace(/\s*\*\/[\s\S]*$/, "").replace(/\s*\n\s*\*\s*/g, " ").trim();
  return { from: at.fileName!.split("/node_modules/").pop()!, words };
}
if (import.meta.main) {
  const d = lay("fiscal", undefined, "deprecated"), page = d + "/w/page.tsx", index = d + "/w/index.ts";
  writeFileSync(page, readFileSync(page, "utf8")
    .replace("import { Button,", "import { usePath, Button as Press, Button,")
    .replace("  const { date, number }", '  // ação — a line that is not ASCII, before every position below\n  const [path, go] = usePath();\n  const old = { kind: "quiet" as const, small: true };\n  const { date, number }')
    .replace('<TextInput label="Client"', '<Button kind="main" busy={collect.pending} onPress={() => go(path)}>One</Button><Press small>Two</Press><Button {...old}>Three</Button>\n      <TextInput label="Client"'));
  writeFileSync(index, readFileSync(index, "utf8").replace("total: z.number(),", "total: z.number(), mail: z.string().email(),"));
  writeTypes(d, await declarationIn(d), "written");
  const r = await check(d); console.log(`tsc alone: exit ${r.code}, ${r.out ? r.out : "says nothing of them"}`);
  const c = new Compiler([TSC], d + "/tc"); await c.open(d + "/tc/tsconfig.json");
  console.log(`errors through the API: ${(await c.errors()).length}`);
  for (const file of [page, index]) for (const s of (await c.suggestions(file)).filter((x) => x.reportsDeprecated)) { const w = replacement(s); console.log(`${place(file, s.pos, d + "/w/")}: ${s.text} ${w?.words || "(no words)"}   [TS${s.code}, declared in ${w?.from}]`); }
  c.close(); process.exit(0);
}
