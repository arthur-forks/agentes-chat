import { expect, test } from "bun:test";
import { z } from "zod";
import { misfitsOf, weighSchema } from "../src/workspace-apps/assignments/fit";

/** ADR 0409 §12: an agent's answer fits the schema of the app that asked, or the agent is told why not, in words. */

const schemaOf = (type: z.ZodType) => z.toJSONSchema(type, { io: "output", unrepresentable: "any" });

const invoice = z.object({
  supplier: z.string().min(2).max(40),
  total: z.number().multipleOf(0.01).positive(),
  currency: z.enum(["BRL", "USD"]),
  due: z.iso.date().nullable(),
  code: z.string().regex(/^NF-\d{4}$/),
  lines: z
    .array(
      z.discriminatedUnion("kind", [
        z.object({ kind: z.literal("item"), count: z.int().min(1) }),
        z.object({ kind: z.literal("discount"), percent: z.number().max(100) }),
      ]),
    )
    .min(1),
  tags: z.record(z.string(), z.boolean()).optional(),
  at: z.tuple([z.number(), z.number()]).optional(),
  site: z.url().optional(),
  counts: z.looseRecord(z.string().regex(/^n_/), z.number()).optional(),
});
const good = {
  supplier: "Acme",
  total: 12.35,
  currency: "BRL",
  due: "2026-12-31",
  code: "NF-0042",
  lines: [{ kind: "item", count: 2 }],
};

test("an answer that its app's z takes fits, and what that refuses doesn't, field by field", async () => {
  const answers = [
    good,
    { ...good, due: null, tags: { late: true }, at: [1, 2], site: "https://example.com/x" },
    { ...good, supplier: "A" },
    { ...good, total: 12.345 },
    { ...good, total: -1 },
    { ...good, total: "12.35" },
    { ...good, currency: "EUR" },
    { ...good, due: "31/12/2026" },
    { ...good, code: "NF-42" },
    { ...good, lines: [] },
    { ...good, lines: [{ kind: "item", count: 0.5 }] },
    { ...good, lines: [{ kind: "discount", percent: 120 }] },
    { ...good, lines: [{ kind: "gift" }] },
    { ...good, tags: { late: "yes" } },
    { ...good, at: [1, 2, 3] },
    { ...good, at: [1] },
    { ...good, site: "not an address" },
    { ...good, counts: { n_a: 1, other: "any" } },
    { ...good, counts: { n_a: "one" } },
    { ...good, more: true },
    Object.fromEntries(Object.entries(good).filter(([name]) => name !== "code")),
    [good],
    "Acme",
    null,
  ];
  const schema = schemaOf(invoice);
  for (const answer of answers) {
    const fits = z.strictObject(invoice.shape).safeParse(answer).success;
    const wrong = await misfitsOf(schema, answer);
    expect([answer, wrong.length === 0]).toEqual([answer, fits]);
  }
});

test("what doesn't fit is said by its place in the answer", async () => {
  const wrong = await misfitsOf(schemaOf(invoice), {
    ...good,
    currency: "EUR",
    lines: [
      { kind: "item", count: 2 },
      { kind: "item", count: "3" },
    ],
    supplier: undefined,
  });
  expect(wrong).toContain('currency is one of "BRL", "USD", and got "EUR"');
  expect(wrong.join("\n")).toContain("lines[1].count is a whole number, and got string");
});

test("a schema that asks for itself is followed", async () => {
  interface Tree {
    name: string;
    under: Tree[];
  }
  const tree: z.ZodType<Tree> = z.lazy(() => z.object({ name: z.string(), under: z.array(tree) }));
  const schema = schemaOf(z.object({ tree }));
  expect(await misfitsOf(schema, { tree: { name: "a", under: [{ name: "b", under: [] }] } })).toEqual([]);
  expect(await misfitsOf(schema, { tree: { name: "a", under: [{ name: 1, under: [] }] } })).toEqual([
    "tree.under[0].name is a text, and got number",
  ]);
});

test("a schema made to take for ever holds nobody up", async () => {
  // Each of its names stands for two of the next.
  const forms = Object.fromEntries(
    Array.from({ length: 60 }, (_, i) => [
      `a${i}`,
      { anyOf: [{ $ref: `#/$defs/a${i + 1}` }, { $ref: `#/$defs/a${i + 1}` }] },
    ]),
  );
  const doubling = { $ref: "#/$defs/a0", $defs: { ...forms, a60: { type: "number" } } };
  const pattern = { type: "string", pattern: "^(a+)+$" };
  const itself = { $ref: "#" };
  const began = performance.now();
  expect(await misfitsOf(doubling, "x")).toEqual(["the answer is too much to check: make it smaller"]);
  expect((await misfitsOf(pattern, `${"a".repeat(60)}b`)).join()).toContain("takes too long");
  expect((await misfitsOf(itself, 1)).length).toBe(1);
  expect(performance.now() - began).toBeLessThan(10_000);
});

test("a long answer under many patterns is let go of before it fills the memory", async () => {
  const patterns = { allOf: Array.from({ length: 700 }, (_, i) => ({ pattern: `^a{1,${i + 1}}` })) };
  const before = process.memoryUsage().rss;
  expect(await misfitsOf(patterns, "a".repeat(250_000))).toEqual(["the answer is too much to check: make it smaller"]);
  expect(process.memoryUsage().rss - before).toBeLessThan(100 * 1024 * 1024);
});

test("a schema that can't be used is refused as the work is given", async () => {
  expect(weighSchema({ type: "string", pattern: "(" })).rejects.toThrow("one of its patterns can't be used");
  expect(weighSchema({ type: "string", description: "x".repeat(40_000) })).rejects.toThrow("longer than 32 KiB");
  // What nobody here would check is said to the app, and not let through.
  expect(weighSchema({ type: "object", minProperties: 2 })).rejects.toThrow("minProperties");
  expect(weighSchema({ properties: { of: { type: "toString" } } })).rejects.toThrow("toString");
  // A field of the answer may have any name.
  expect(
    await weighSchema({ properties: { minProperties: { type: "number", default: { minProperties: 1 } } } }),
  ).toContain("minProperties");
});
