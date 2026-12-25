/** An app's sockets as whoever looks after the app reads them (ADR 0408 §10): facts alone, whoever reads. */
import { APP_SOCKETS_OPEN_PER_ORG, APP_SOCKETS_SHOWN, type AppCallKind } from "@agenteschat/adapters";
import { and, type Database, desc, eq, isNotNull, isNull, lt, schema } from "@agenteschat/db";
import { UUID } from "../../authority";
import { activityReader } from "../activity/reader";
import type { Asking } from "../requests";
import type { AppSocketReason } from "./relay";

const { workspaceAppSockets: sockets } = schema;

export interface AppSocketLine {
  id: string;
  host: string;
  /** What of the app's code opened it, and its name in the source. */
  openedIn: AppCallKind;
  openedBy: string;
  openedAt: Date;
  /** What went each way, as of the last few seconds while it is open. */
  received: { messages: number; bytes: number };
  sent: { messages: number; bytes: number };
  /** Null while it is open. */
  closed: {
    at: Date;
    by: "app" | "service" | "server";
    /** Null: a cut, or a close that said none. */
    code: number | null;
    /** The server's own, where it closed it. */
    reason: AppSocketReason | null;
  } | null;
}

export interface AppSocketsAsked {
  /** Only the ones of one key of a Listener, or of one Step. */
  listener?: string;
  step?: string;
  /** The last one of the page before. */
  before?: string;
}
export interface AppSocketsPage {
  /** Every one that is open, the newest first. */
  open: AppSocketLine[];
  closed: AppSocketLine[];
  /** The `before` of the next page of closed ones. */
  next: string | null;
}

function lineOf(row: typeof sockets.$inferSelect): AppSocketLine {
  const { id, host, openedIn, openedBy, openedAt, closedAt, closedBy, code, reason } = row;
  return {
    ...{ id, host, openedBy, openedAt, openedIn: openedIn as AppCallKind },
    received: { messages: row.receivedMessages, bytes: row.receivedBytes },
    sent: { messages: row.sentMessages, bytes: row.sentBytes },
    closed:
      closedAt && closedBy ? { at: closedAt, by: closedBy, code, reason: reason as AppSocketReason | null } : null,
  };
}

export async function appSockets(
  db: Database,
  asking: Asking,
  { listener, step, before }: AppSocketsAsked = {},
): Promise<AppSocketsPage> {
  const { app } = await activityReader(db, asking);
  if ([listener, step].some((id) => id !== undefined && !UUID.test(id))) return { open: [], closed: [], next: null };
  const its = and(
    eq(sockets.appId, app.id),
    listener ? eq(sockets.listenerId, listener) : undefined,
    step ? eq(sockets.stepId, step) : undefined,
  );
  const isNext = before !== undefined && UUID.test(before);
  const [open, closed] = await Promise.all([
    isNext
      ? []
      : db
          .select()
          .from(sockets)
          .where(and(its, isNull(sockets.closedAt)))
          .orderBy(desc(sockets.id))
          .limit(APP_SOCKETS_OPEN_PER_ORG),
    db
      .select()
      .from(sockets)
      .where(and(its, isNotNull(sockets.closedAt), isNext ? lt(sockets.id, before) : undefined))
      .orderBy(desc(sockets.id))
      .limit(APP_SOCKETS_SHOWN + 1),
  ]);
  const page = closed.slice(0, APP_SOCKETS_SHOWN);
  return {
    open: open.map(lineOf),
    closed: page.map(lineOf),
    next: closed.length > page.length ? (page.at(-1)?.id ?? null) : null,
  };
}
