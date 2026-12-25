/** What the paired phone of the WhatsApp inbox writes, and when: the gate its keys and messages go through together. */
import { expect, test } from "bun:test";
import { Kept, type Statement } from "../../../docs/examples/whatsapp-inbox/lib/phone/kept";

/** An App database that notes what it is given, and answers a batch only once it is let. */
async function around() {
  const batches: Statement[][] = [];
  const waits: (() => void)[] = [];
  const sql = {
    exec: async () => ({ rows: [] }),
    batch: async (statements: Statement[]) => {
      batches.push(statements);
      await new Promise<void>((done) => waits.push(done));
      return [];
    },
  };
  const written = (rows: string[]): Statement[] => [["rows", JSON.stringify(rows)]];
  const { kept } = await Kept.open({ sql } as never, "1", [], written);
  const until = async (is: () => boolean) => {
    while (!is()) await Bun.sleep(1);
  };
  return { batches, kept, until, answers: () => waits.shift()?.() };
}
const sizeOf = (given: unknown) => new TextEncoder().encode(JSON.stringify(given)).length;

test("a copy that ends keeps no key without the message it opened", async () => {
  const { batches, kept, until, answers } = await around();
  const left: string[] = [];
  kept.set("session", "ada", "1");
  kept.add("one");
  await until(() => batches.length === 1);
  kept.leave(() => left.push("has one"));
  // The next message is being opened as the copy is told to end, and never comes to be a row.
  kept.set("session", "ada", "2");
  const sealed = kept.seal();
  kept.set("session", "ada", "3");
  kept.leave(() => left.push("has two"));
  answers();
  await sealed;
  await Bun.sleep(5);
  expect(batches).toHaveLength(1);
  // Nothing says that the second was received, so WhatsApp gives it to the next copy.
  expect(left).toEqual([]);
});

test("a burst of long messages stays under what one transaction takes, and the keys go with the last", async () => {
  const { batches, kept, until, answers } = await around();
  const long = "ж".repeat(60_000);
  for (let i = 0; i < 40; i++) kept.add(`${i} ${long}`);
  kept.set("session", "ada", "1");
  const settled = kept.settled();
  let isOver = false;
  void settled.then(() => {
    isOver = true;
  });
  await until(() => {
    answers();
    return isOver;
  });
  // Each row stands in five statements of the inbox's own.
  for (const batch of batches) expect(sizeOf(batch.filter(([text]) => text === "rows")) * 5).toBeLessThan(4_000_000);
  const rows = batches.flatMap((batch) =>
    batch.flatMap(([text, given]) => (text === "rows" ? JSON.parse(`${given}`) : [])),
  );
  expect(rows.map((row: string) => Number.parseInt(row, 10))).toEqual(Array.from({ length: 40 }, (_, i) => i));
  const withKeys = batches.findIndex((batch) => batch.some(([text]) => text.includes("phone_keys")));
  expect(withKeys).toBe(batches.length - 1);
});
