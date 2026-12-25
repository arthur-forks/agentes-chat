/**
 * What the paired device has to know, in the app's tables. The library changes its keys a few at a time while it reads one
 * message, and none of those changes may stand without the message: a copy cut off in between would have used up the key
 * that opens it. So a change waits here in memory, until all that belongs together goes to the tables in one transaction,
 * and nothing leaves for WhatsApp before that: what WhatsApp hears was received is here to stay.
 */
import type { Ctx } from "@agenteschat/app";

export type Statement = [string, ...unknown[]];

/** Characters of keys in one statement, and of all of them in one transaction: the database takes 1 MB and 4 MB. */
const STATEMENT = 700_000;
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

  /** Lets something leave for WhatsApp, in its turn, once whatever changed before it is kept. */
  leave(send: () => void) {
    if (this.#broken) return;
    if (!this.#writing) return send();
    this.#leaving.push(send);
  }

  /** Resolves once all that changed is kept. */
  async settled(): Promise<void> {
    while (this.#writing) await this.#writing;
    if (this.#broken) throw this.#broken;
  }

  #flush() {
    if (this.#writing || this.#broken) return;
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
    while (this.#changed.size + this.#rows.length + this.#leaving.length > 0) {
      // From a message's first key to the message itself the library waits for nothing but these stores, which answer from
      // memory. Once a timer fires all of that has happened, so what is taken below is whole.
      await new Promise((done) => setTimeout(done, 0));
      const [changed, rows, leaving, after] = [this.#changed, this.#rows, this.#leaving, this.#after];
      [this.#changed, this.#rows, this.#leaving, this.#after] = [new Map(), [], [], []];
      const statements = [...this.#keys(changed), ...(rows.length > 0 ? this.#written(rows) : [])];
      if (statements.length > 0) await this.#ctx.sql.batch(statements);
      for (const send of leaving) send();
      for (const done of after) done();
    }
  }

  #keys(changed: Map<string, string | null>): Statement[] {
    const parts: { kind: string; id: string; value: string | null }[][] = [[]];
    let size = 0;
    for (const [key, value] of changed) {
      const at = key.indexOf(":");
      size += key.length + (value?.length ?? 0) + 40;
      if (size > STATEMENT) {
        parts.push([]);
        size = 0;
      }
      parts.at(-1)?.push({ kind: key.slice(0, at), id: key.slice(at + 1), value });
    }
    const of = "jsonb_to_recordset($2::jsonb) as k (kind text, id text, value text)";
    return parts
      .filter((part) => part.length > 0)
      .flatMap((part): Statement[] => {
        const given = JSON.stringify(part);
        return [
          [
            `insert into phone_keys (phone, kind, id, value) select $1, kind, id, value from ${of} where value is not null
            on conflict (phone, kind, id) do update set value = excluded.value`,
            ...[this.#phone, given],
          ],
          [
            `delete from phone_keys p using ${of} where p.phone = $1 and p.kind = k.kind and p.id = k.id and k.value is null`,
            ...[this.#phone, given],
          ],
        ];
      });
  }
}
