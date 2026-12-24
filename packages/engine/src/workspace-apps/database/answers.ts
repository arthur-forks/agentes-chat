/** What a trip to an app's database answers, and how it says no. */
import { type AppDatabaseError, type AppFailure, AppRefusal } from "@agenteschat/adapters";
import { RETIRED_STATE, retired } from "../listeners/holds";
import { FUNCTIONS_SCHEMA, SUPERSEDED_STATE, TOO_LARGE_STATE } from "./shape";

export const refusal = (code: string, more: Partial<AppFailure> = {}) =>
  new AppRefusal({ code, retryable: false, ...more });

/** Why no statement of the app's runs: its database didn't pass the standing check, on this read or an earlier one. */
export const notSafe = () => refusal("paused", { reason: "database" });

/** The database takes no statement of an app's now, and may in a moment. */
export const away = () => refusal("unreachable", { reason: "database", retryable: true });

/** What asked is a try of a Step that another try has taken the place of, or that was stopped. */
export const superseded = () => refusal("failed", { reason: "superseded" });

/** Long enough for a database's own words, and short enough for an answer's header. */
const WHAT_CHARS = 500;
const short = (text: string) => (text.length > WHAT_CHARS ? `${text.slice(0, WHAT_CHARS - 1)}…` : text);

/** Which statement, where there are several, and whether what was called may only read. */
export type Place = { at: number; of: number; readOnly: boolean };
export const placed = (what: string, { at, of }: Pick<Place, "at" | "of">) =>
  short(of > 1 ? `statement ${at + 1}: ${what}` : what);

/** Whether it was the server's own function that failed, and not the statement in it. */
export const isOwnFault = ({ state, message }: AppDatabaseError) =>
  state === "42501" || (state === "42883" && message.includes(`${FUNCTIONS_SCHEMA}.`));

/** Whether it says nothing an app's author could act on: a write is refused as in a read where the server only reads. */
export const isOfServer = ({ kind, state }: AppDatabaseError, { readOnly }: Place) =>
  kind === "unreachable" || (state === "25006" && !readOnly);

const NO_ROOM = "it needs more room to sort or gather rows than the server has: ask for less, or for a part at a time";

export function databaseRefusal(error: AppDatabaseError, place: Place): AppRefusal {
  if (error.kind === "timed_out") return refusal("timed_out", { retryable: !error.unsure });
  if (isOfServer(error, place)) return refusal("unreachable", { reason: "database", retryable: !error.unsure });
  if (error.kind === "no_room")
    return refusal("sql_error", { what: placed(NO_ROOM, place), reason: error.state ?? undefined });
  if (error.state === TOO_LARGE_STATE) return refusal("answer_too_large", { reason: error.message });
  if (error.state === SUPERSEDED_STATE) return superseded();
  if (error.state === RETIRED_STATE) return retired();
  if (error.state === "25006") return refusal("read_only");
  if (isOwnFault(error)) return notSafe();
  // PostgreSQL's own code, by which an app tells a row that is there already from a mistake.
  return refusal("sql_error", { what: placed(error.message, place), reason: error.state ?? undefined });
}

/**
 * One statement's answer as JSON, its rows as PostgreSQL wrote them: a list of texts for each, in its columns' order.
 * The types say how to read a text (`packages/app/src/sql.ts`).
 */
export function rowsAnswer([types = "[]", names, ...rows]: string[], place: Place): string {
  if (names === undefined) return `{"types":${types},"names":[],"rows":[],"count":0}`;
  const seen = new Set<string>();
  for (const name of JSON.parse(names) as string[]) {
    if (seen.has(name)) throw refusal("ambiguous_columns", { what: placed(name, place) });
    seen.add(name);
  }
  return `{"types":${types},"names":${names},"rows":[${rows.join(",")}],"count":${rows.length}}`;
}
export const countAnswer = (count: unknown) => `{"count":${Number(count)}}`;
/** How the answer of a statement that found or changed no row ends. */
export const NONE_COUNTED = `"count":0}`;
/** The count that such an answer ends with. */
export const countedIn = (answer: string): number | null => {
  const [, count] = /"count":(\d+)\}$/.exec(answer) ?? [];
  return count === undefined ? null : Number(count);
};
