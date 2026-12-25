/**
 * What a test may ask for, and how it hears no (ADR 0412 §6). It acts inside the Reach that a person approved for the app,
 * and where that is what stands in its way the refusal names it: `needs_approval`, with what. The one place for that: what
 * a test may not have for another reason, a browser among it, is refused by name here too.
 */
import { type AppCall, AppRefusal, hostTakesIn } from "@agenteschat/adapters";
import { PLATFORM_URL } from "@agenteschat/app/sql";
import { and, type Executor, eq, schema } from "@agenteschat/db";
import type { AppRef, AppTest } from "../database/records";
import { ANY_SITE } from "../hosts";
import { type WaitsForPiece, waitsNow } from "../versions";
import { isTestSql } from "./end";

const { workspaceApps } = schema;

/** The test ended, by itself or as its Version went live, while a call of its code ran. */
export const testOver = () => new AppRefusal({ code: "stopping", reason: "test_over", retryable: false });

export const isTestGoing = async (db: Executor, app: Pick<AppRef, "id" | "orgId">): Promise<boolean> => {
  const its = and(eq(workspaceApps.id, app.id), eq(workspaceApps.orgId, app.orgId), isTestSql);
  return (await db.select({ id: workspaceApps.id }).from(workspaceApps).where(its)).length > 0;
};

/** What of a Version still needs somebody's approval, where its code asks for `what` as one of these kinds. */
export async function unapproved(
  db: Executor,
  test: AppTest,
  kinds: readonly WaitsForPiece["kind"][],
  what: string | undefined,
): Promise<WaitsForPiece | null> {
  const waits = await waitsNow(db, { appId: test.of, declaration: test.declaration });
  const named = ({ kind, name }: WaitsForPiece) => {
    if (kind === "view" || name === what) return true;
    // An account's own hosts are approved with it.
    if (kind === "account") {
      const { hosts = [] } = (name !== null && test.declaration.accounts[name]) || {};
      return what !== undefined && hosts.some((one) => hostTakesIn(one, what));
    }
    if (kind !== "host") return false;
    // A Version that asks for any site says so of every address it names no other way.
    return name === null || (what !== undefined && hostTakesIn(name, what));
  };
  const those = waits.filter((one) => kinds.includes(one.kind) && named(one));
  return those.find(({ name }) => name !== null) ?? those[0] ?? null;
}
/** As a refusal has it. */
export const nameOf = ({ kind, name }: WaitsForPiece) => name ?? (kind === "view" ? "lentView" : ANY_SITE);
export const needsApproval = (piece: WaitsForPiece) =>
  new AppRefusal({ code: "needs_approval", what: nameOf(piece), reason: piece.kind, retryable: false });

/** Refuses what a test's code, or whoever drives it, starts by that name without anyone having approved it. */
export async function requireApproved(
  db: Executor,
  { test }: Pick<AppRef, "test">,
  kind: WaitsForPiece["kind"],
  name: string,
): Promise<void> {
  const piece = test ? await unapproved(db, test, [kind], name) : null;
  if (piece) throw needsApproval(piece);
}

/** Which kinds of piece an ask is refused for, by where it went. */
const KINDS: readonly (readonly [RegExp, readonly WaitsForPiece["kind"][]])[] = [
  [/^\/(?:places|posts|assignments)\//, ["need"]],
  [/^\/makes\//, ["makes", "need"]],
  [/^\/accounts\//, ["account"]],
  [/^\/webhooks\//, ["webhook"]],
];
const REACH = new Set(["host_not_approved", "not_bound", "not_lent"]);

/**
 * Stands before all that the code of a test asks. The app's own code, which `app.test` says it isn't, is answered as ever.
 */
export function askedInTest(db: Executor | undefined, app: AppRef, ask: AppCall["ask"]): AppCall["ask"] {
  const { test } = app;
  if (!test) return ask;
  return async (request, whole) => {
    // Its data may be going by now.
    if (!db || !(await isTestGoing(db, app))) throw testOver();
    try {
      return await ask(request, whole);
    } catch (error) {
      if (!(error instanceof AppRefusal) || !REACH.has(error.failure.code)) throw error;
      const { code, what, reason } = error.failure;
      const { origin, pathname } = new URL(request.url);
      const kinds =
        origin !== PLATFORM_URL
          ? (["host", "account"] as const)
          : code === "not_lent" && reason === "view"
            ? (["view"] as const)
            : (KINDS.find(([path]) => path.test(pathname))?.[1] ?? []);
      const piece = kinds.length > 0 ? await unapproved(db, test, kinds, what) : null;
      throw piece ? needsApproval(piece) : error;
    }
  };
}
