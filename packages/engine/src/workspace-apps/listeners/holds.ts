/**
 * The one check of a Listener's copy (ADR 0407 §3): whether it is still the copy of its key. Whatever a copy asks goes
 * through it as it is asked (`answerApp`), and what it writes once more in the transaction that writes it: there the key is
 * held against another copy until that is kept, so that no write of an older one lands after a newer one began.
 */
import { AppRefusal } from "@agenteschat/adapters";
import { type Executor, rowsOf, sql } from "@agenteschat/db";

/** Which copy of which key asks. */
export interface CopyRef {
  id: string;
  generation: number;
  /** The Version it runs. */
  versionId?: string;
}

/** What `agentes_apps_run.holds` raises for a copy that isn't its key's any more. */
export const RETIRED_STATE = "APRET";

const isCopy = (id: string, generation: string) =>
  `select 1 from public.workspace_app_listeners l where l.id = ${id} and l.generation = ${generation}
    and l.holder is not null`;
/**
 * Whoever retires a copy takes its row `for update`, which waits for this and which this waits for. A renewal of the lease
 * doesn't, so an app's long statement holds no renewal up.
 */
export const holdsCopy = (id: string, generation: string) => `${isCopy(id, generation)} for key share`;

export const retired = () => new AppRefusal({ code: "stopping", retryable: false });

async function requireIt(db: Executor, { copy }: { copy?: CopyRef }, ask: typeof isCopy): Promise<void> {
  if (!copy) return;
  const text = ask(`'${copy.id.replaceAll("'", "")}'::uuid`, String(Math.trunc(copy.generation)));
  if (rowsOf(await db.execute(sql.raw(text))).length === 0) throw retired();
}
/** Throws the refusal an older copy meets. Nothing asked by anything but a Listener is looked at. */
export const requireCopy = (db: Executor, app: { copy?: CopyRef }) => requireIt(db, app, isCopy);
/** The same in a transaction that writes what the copy asked for: it stays its key's copy until that is kept. */
export const holdCopy = (tx: Executor, app: { copy?: CopyRef }) => requireIt(tx, app, holdsCopy);
