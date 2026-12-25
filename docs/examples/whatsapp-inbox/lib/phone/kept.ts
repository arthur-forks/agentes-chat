/**
 * What the paired device has to know, in the app's tables. The library changes its keys a few at a time while it reads one
 * message, and none of those changes may stand without the message: a copy cut off in between would have used up the key
 * that opens it. So a change waits here in memory, until all that belongs together goes to the tables in one transaction,
 * and nothing leaves for WhatsApp before that: what WhatsApp hears was received is here to stay.
 */
import type { Ctx } from "@agenteschat/app";

export type Statement = [string, ...unknown[]];

/** Bytes of keys in one statement: the database takes 1 MB in it, and 4 MB in a transaction. */
const STATEMENT = 700_000;
/** Bytes of rows in one transaction. Each stands in up to five of its statements. */
const ROWS = 500_000;
/** Of what is only read when it is needed, how much stays in memory. */
const REMEMBERED = 5_000;

const encode = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
/** Whatever a value holds, by its own fields: some of the library's objects write themselves in another way as JSON. */
function plain(value: unknown): unknown {
  if (value instanceof Uint8Array) return { $: encode(value) };
  if (Array.isArray(value)) return value.map(plain);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(Object.entries(value).map(([key, its]) => [key, plain(its)]));
}
export const pack = (value: unknown) => JSON.stringify(plain(value));
export const unpack = <T>(text: string): T =>
  JSON.parse(text, (_, value) =>
    typeof value?.$ === "string" ? new Uint8Array(Buffer.from(value.$, "base64")) : value,
  ) as T;

/** A list in parts that weigh no more than `most`, but for one that does so by itself. */
export function inWeightOf<T>(most: number, list: T[]): T[][] {
  const parts: T[][] = [];
  let left = 0;
  for (const one of list) {
    const weight = Buffer.byteLength(JSON.stringify(one));
    if (weight > left || parts.length === 0) {
      parts.push([]);
      left = most;
    }
    parts.at(-1)?.push(one);
    left -= weight;
  }
  return parts;
}

/** `Row`: what is kept beside the keys, such as a message. */
export class Kept<Row> {
  readonly #ctx: Ctx;
  readonly #phone: string;
  /** Rows as statements: a few, however many rows came together. */
  readonly #written: (rows: Row[]) => Statement[];
  /** Null: there is none. Without an entry nobody looked yet. */
  readonly #known = new Map<string, string | null>();
  #changed = new Map<string, string | null>();
  #rows: Row[] = [];
  #leaving: (() => void)[] = [];
  #after: (() => void)[] = [];
  #writing: Promise<void> | null = null;
  #broken: Error | null = null;
  #sealed = false;
  #onBroken: (error: Error) => void = () => {};

  private constructor(ctx: Ctx, phone: string, written: (rows: Row[]) => Statement[]) {
    this.#ctx = ctx;
    this.#phone = phone;
    this.#written = written;
  }

  /** `whole`: the kinds that are read now, all of each. The others are read as they are asked for. */
  static async open<Row>(ctx: Ctx, phone: string, whole: string[], written: (rows: Row[]) => Statement[]) {
    const kept = new Kept(ctx, phone, written);
    const all = whole.map(() => new Map<string, string>());
    let after: [string, string] = ["", ""];
    for (;;) {
      const { rows } = await ctx.sql.exec<{ kind: string; id: string; value: string }>(
        `select kind, id, value from phone_keys
        where phone = $1 and kind = any($2::text[]) and (kind, id) > ($3, $4) order by kind, id limit 1000`,
        ...[phone, whole, ...after],
      );
      for (const { kind, id, value } of rows) all[whole.indexOf(kind)]?.set(id, value);
      const last = rows.at(-1);
      if (!last || rows.length < 1000) return { kept, all };
      after = [last.kind, last.id];
    }
  }

  /** Told once, when what changed can't be written: nothing more leaves, and the copy has to end. */
  onBroken(told: (error: Error) => void) {
    this.#onBroken = told;
  }

  set(kind: string, id: string, value: string | null) {
    const key = `${kind}:${id}`;
    this.#changed.set(key, value);
    this.#known.delete(key);
    this.#known.set(key, value);
    this.#flush();
  }

  async read(kind: string, ids: readonly string[]): Promise<(string | null)[]> {
    const asked = ids.filter((id) => !this.#known.has(`${kind}:${id}`));
    if (asked.length > 0) {
      const { rows } = await this.#ctx.sql.exec<{ id: string; value: string }>(
        "select id, value from phone_keys where phone = $1 and kind = $2 and id = any($3::text[])",
        ...[this.#phone, kind, [...new Set(asked)]],
      );
      const found = new Map(rows.map(({ id, value }) => [id, value]));
      // What changed while the answer was on its way is newer than the answer.
      for (const id of asked)
        if (!this.#known.has(`${kind}:${id}`)) this.#known.set(`${kind}:${id}`, found.get(id) ?? null);
    }
    const values = ids.map((id) => this.#known.get(`${kind}:${id}`) ?? null);
    for (const [key] of this.#known) {
      if (this.#known.size <= REMEMBERED) break;
      if (!this.#changed.has(key)) this.#known.delete(key);
    }
    return values;
  }

  /** A row that belongs with the keys that just changed. `after`: once it is there. */
  add(row: Row, after?: () => void) {
    this.#rows.push(row);
    if (after) this.#after.push(after);
    this.#flush();
  }

  /** `done`: once whatever changed until now is kept. */
  afterwards(done: () => void) {
    this.#after.push(done);
    this.#flush();
  }

  /**
   * Nothing more is written than what is on its way, for a copy that ends. The library goes on for a moment, and drops the
   * message it was opening: the key that it used up is dropped here, so WhatsApp gives both to the next copy.
   */
  async seal(): Promise<void> {
    this.#sealed = true;
    [this.#changed, this.#rows, this.#leaving, this.#after] = [new Map(), [], [], []];
    await this.#writing;
  }

  /** Lets something leave for WhatsApp, in its turn, once whatever changed before it is kept. */
  leave(send: () => void) {
    if (this.#broken || this.#sealed) return;
    if (!this.#writing) return send();
    this.#leaving.push(send);
  }

  /** Resolves once all that changed is kept. */
  async settled(): Promise<void> {
    while (this.#writing) await this.#writing;
    if (this.#broken) throw this.#broken;
  }

  #flush() {
    if (this.#writing || this.#broken || this.#sealed) return;
    this.#writing = this.#write()
      .catch((error) => {
        this.#broken = error instanceof Error ? error : new Error(String(error));
        this.#onBroken(this.#broken);
      })
      .finally(() => {
        this.#writing = null;
      });
  }

  async #write() {
    while (!this.#sealed && this.#changed.size + this.#rows.length + this.#leaving.length + this.#after.length > 0) {
      // From a message's first key to the message itself the library waits for nothing but these stores, which answer from
      // memory. Once a timer fires all of that has happened, so what is taken below is whole.
      await new Promise((done) => setTimeout(done, 0));
      const [changed, rows, leaving, after] = [this.#changed, this.#rows, this.#leaving, this.#after];
      [this.#changed, this.#rows, this.#leaving, this.#after] = [new Map(), [], [], []];
      const parts = inWeightOf(ROWS, rows);
      const last = parts.pop() ?? [];
      // A message without its key is no harm: it comes again, and is there already. The keys go with the last of them.
      for (const some of parts) await this.#ctx.sql.batch(this.#written(some));
      const statements = [...this.#keys(changed), ...(last.length > 0 ? this.#written(last) : [])];
      if (statements.length > 0) await this.#ctx.sql.batch(statements);
      for (const send of leaving) send();
      for (const done of after) done();
    }
  }

  #keys(changed: Map<string, string | null>): Statement[] {
    const all = [...changed].map(([key, value]) => {
      const at = key.indexOf(":");
      return { kind: key.slice(0, at), id: key.slice(at + 1), value };
    });
    const of = "jsonb_to_recordset($2::jsonb) as k (kind text, id text, value text)";
    const statement = (text: string, some: typeof all): Statement => [text, this.#phone, JSON.stringify(some)];
    const there = all.filter(({ value }) => value !== null);
    const gone = all.filter(({ value }) => value === null);
    return [
      ...inWeightOf(STATEMENT, there).map((some) =>
        statement(
          `insert into phone_keys (phone, kind, id, value) select $1, kind, id, value from ${of} where true
          on conflict (phone, kind, id) do update set value = excluded.value`,
          some,
        ),
      ),
      ...inWeightOf(STATEMENT, gone).map((some) =>
        statement(`delete from phone_keys p using ${of} where p.phone = $1 and p.kind = k.kind and p.id = k.id`, some),
      ),
    ];
  }
}
