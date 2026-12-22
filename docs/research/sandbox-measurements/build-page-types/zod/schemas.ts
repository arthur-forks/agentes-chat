// The schemas such an app writes, and what z.toJSONSchema gives for each: as an input (what a caller sends), as an
// output (what a tool answers). Runs in workerd and in Bun alike: `rows()` is plain data.
import { z } from "zod";
const cases: Record<string, () => z.ZodType> = {
  "z.string()": () => z.string(),
  "z.string().min(1).max(200)": () => z.string().min(1).max(200),
  "z.string().regex(/^[a-z]+$/i)": () => z.string().regex(/^[a-z]+$/i),
  "z.email()": () => z.email(),
  "z.url()": () => z.url(),
  "z.uuid()": () => z.uuid(),
  "z.iso.date()": () => z.iso.date(),
  "z.iso.datetime()": () => z.iso.datetime(),
  "z.date()": () => z.date(),
  "z.coerce.date()": () => z.coerce.date(),
  "z.coerce.number()": () => z.coerce.number(),
  "z.codec(iso string → Date)": () => z.codec(z.iso.datetime(), z.date(), { decode: (s) => new Date(s), encode: (d) => d.toISOString() }),
  "z.number().int().min(1).max(100)": () => z.number().int().min(1).max(100),
  "z.int()": () => z.int(),
  "z.bigint()": () => z.bigint(),
  "z.boolean()": () => z.boolean(),
  "z.stringbool()": () => z.stringbool(),
  "z.null()": () => z.null(),
  "z.undefined()": () => z.undefined(),
  "z.any()": () => z.any(),
  "z.unknown()": () => z.unknown(),
  "z.literal('a')": () => z.literal("a"),
  "z.enum(['a','b'])": () => z.enum(["a", "b"]),
  "z.object({ a, b? })": () => z.object({ a: z.string(), b: z.number().optional() }),
  "z.strictObject({ a })": () => z.strictObject({ a: z.string() }),
  "z.looseObject({ a })": () => z.looseObject({ a: z.string() }),
  "z.object({ a: nullable })": () => z.object({ a: z.string().nullable() }),
  "z.object({ a: nullish })": () => z.object({ a: z.string().nullish() }),
  "z.object({ n: default(20) })": () => z.object({ n: z.number().default(20) }),
  "z.object({ n: prefault(20) })": () => z.object({ n: z.number().prefault(20) }),
  "z.object({ n: catch(20) })": () => z.object({ n: z.number().catch(20) }),
  "z.object({ d: default(() => now) })": () => z.object({ d: z.string().default(() => String(Date.now())) }),
  "z.array(z.string()).min(1)": () => z.array(z.string()).min(1),
  "z.tuple([string, number])": () => z.tuple([z.string(), z.number()]),
  "z.union([string, number])": () => z.union([z.string(), z.number()]),
  "z.discriminatedUnion('kind', …)": () => z.discriminatedUnion("kind", [z.object({ kind: z.literal("a"), x: z.string() }), z.object({ kind: z.literal("b"), y: z.number() })]),
  "z.intersection(a, b)": () => z.intersection(z.object({ a: z.string() }), z.object({ b: z.string() })),
  "z.record(string, number)": () => z.record(z.string(), z.number()),
  "z.record(enum, number)": () => z.record(z.enum(["a", "b"]), z.number()),
  "z.partialRecord(enum, number)": () => z.partialRecord(z.enum(["a", "b"]), z.number()),
  "z.map(string, number)": () => z.map(z.string(), z.number()),
  "z.set(string)": () => z.set(z.string()),
  "z.file()": () => z.file(),
  "z.instanceof(Uint8Array)": () => z.instanceof(Uint8Array),
  "z.custom()": () => z.custom<string>(),
  "z.string().refine(f)": () => z.string().refine((s) => s !== "x", "not x"),
  "z.object().refine(from < to)": () => z.object({ from: z.number(), to: z.number() }).refine((o) => o.from < o.to, "from is after to"),
  "z.string().transform(length)": () => z.string().transform((s) => s.length),
  "z.string().transform().pipe(number)": () => z.string().transform((s) => s.length).pipe(z.number()),
  "z.string().trim().toLowerCase()": () => z.string().trim().toLowerCase(),
  "z.preprocess(f, number)": () => z.preprocess((v) => Number(v), z.number()),
  "z.string().brand('Id')": () => z.string().brand("Id"),
  "z.string().describe('…')": () => z.string().describe("The client's id"),
  "z.string().meta({ title, examples })": () => z.string().meta({ title: "Client", examples: ["7"] }),
  "z.lazy (a tree)": () => { type N = { name: string; children: N[] }; const Node: z.ZodType<N> = z.lazy(() => z.object({ name: z.string(), children: z.array(Node) })); return Node; },
  "a getter (a tree)": () => { const Node = z.object({ name: z.string(), get children() { return z.array(Node); } }); return Node; },
  "one schema used twice": () => { const A = z.object({ street: z.string() }); return z.object({ home: A, work: A }); },
  "z.json()": () => z.json(),
  "z.function()": () => z.function() as unknown as z.ZodType,
  "z.promise(string)": () => z.promise(z.string()),
  "z.readonly()": () => z.object({ a: z.string() }).readonly(),
  "z.templateLiteral(['id-', number])": () => z.templateLiteral(["id-", z.number()]),
};
export function rows() {
  const get = (s: z.ZodType, io: "input" | "output") => { try { const { $schema, ...rest } = z.toJSONSchema(s, { io }) as Record<string, unknown>; void $schema; return JSON.stringify(rest); } catch (e) { return "THROWS " + (e as Error).message.split("\n")[0]; } };
  return Object.entries(cases).map(([name, make]) => ({ name, input: get(make(), "input"), output: get(make(), "output") }));
}
/** Where in a tool's schema the part that has no JSON Schema is: what a build could say instead of Zod's sentence. */
const NOT = ["date", "bigint", "symbol", "undefined", "void", "map", "set", "transform", "nan", "custom", "function"];
export function whereNot(s: z.ZodType, io: "input" | "output") {
  const at: string[] = [];
  z.toJSONSchema(s, { io, unrepresentable: "any", override: (c) => { const type = (c.zodSchema as any)._zod.def.type; if (NOT.includes(type)) at.push(`${(c.path as (string | number)[]).filter((p) => !["properties", "items", "anyOf"].includes(String(p))).join(".")}: ${type}`); } });
  return at;
}
if (import.meta.main) { for (const r of rows()) console.log(`${r.name}\n   input   ${r.input}\n   output  ${r.output === r.input ? "the same" : r.output}`); console.log("where:", whereNot(z.object({ rows: z.array(z.object({ id: z.string(), filed: z.date() })), n: z.bigint().optional() }), "output")); }
