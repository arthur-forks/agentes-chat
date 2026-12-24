/**
 * `ctx.notifications` as the server answers it (ADR 0409 §11; `packages/app/src/notifications.ts` asks): what an app
 * raises or resolves is checked and kept here, and a job then makes the inboxes say so (`deliver.ts`).
 */
import { createHash, randomUUID } from "node:crypto";
import {
  APP_NOTICE_KEY_CHARS,
  APP_NOTICE_LINE_CHARS,
  APP_NOTICE_TITLE_CHARS,
  type AppCaller,
} from "@agenteschat/adapters";
import { and, eq, schema, sql, type Transaction } from "@agenteschat/db";
import { z } from "zod";
import { cutMarked } from "../../format";
import { enqueue } from "../../outbox";
import { isKept, link, nth, word } from "../asked";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { type AskingStep, writeOf } from "../executions/ask";
import { type AppExecutionDeps, holdApp, keepReceipt, receiptOf } from "../executions/state";
import { mayNotify } from "./people";

const { users, workspaceAppNotices } = schema;

/** Job: every inbox says what an app asked last of one of its keys. */
export const APP_NOTICE_JOB = "workspace_app.notice";

/** What stands for a key wherever it is written down: the app's own may hold somebody's number or address. */
export const noticeKey = (key: string) => createHash("sha256").update(key).digest("base64url");

/**
 * The app's words as plain text in one line: what breaks a line is a space, and what reorders or hides letters is gone,
 * so that a title can't read as something else on a lock screen.
 */
const inert = (text: string) =>
  text
    .replace(/[\p{Cc}\p{Zl}\p{Zp}\s]+/gu, " ")
    .replace(/[\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, "")
    .trim();
const words = (most: number) =>
  z
    .string()
    .refine(isKept)
    .transform((text) => cutMarked(inert(text), most));

const NOTICE_ASKS = {
  raise: z
    .object({
      key: word(APP_NOTICE_KEY_CHARS),
      to: z.union([
        z.literal("audience"),
        z.strictObject({ person: word(200) }),
        z.strictObject({ level: z.enum(["use", "edit"]) }),
      ]),
      title: words(APP_NOTICE_TITLE_CHARS).refine((text) => text !== ""),
      line: words(APP_NOTICE_LINE_CHARS).optional(),
      link: link.optional(),
      waits: z.boolean().default(false),
      nth,
    })
    .transform(({ key, nth, ...notice }) => ({ key, nth, notice })),
  resolve: z.object({ key: word(APP_NOTICE_KEY_CHARS), nth }).transform((asked) => ({ ...asked, notice: null })),
};
export type NoticeAsk = keyof typeof NOTICE_ASKS;
export const isNoticeAsk = (what: string): what is NoticeAsk => Object.hasOwn(NOTICE_ASKS, what);
/** Written as JSON, with room for words that are cut. */
export const NOTICE_ASK_BYTES = 64 * 1024;

/** The answer as JSON. Null: the app's own code wrote what no `ctx` of ours asks. */
export async function answerNotice(
  deps: Pick<AppExecutionDeps, "db" | "wake" | "now">,
  app: AppRef,
  { readOnly, caller, step }: { readOnly: boolean; caller: AppCaller; step?: AskingStep },
  what: NoticeAsk,
  body: unknown,
): Promise<string | null> {
  const asked = NOTICE_ASKS[what].safeParse(body);
  if (!asked.success) return null;
  if (readOnly) throw refusal("read_only");
  const { key, nth, notice } = asked.data;
  // Which time it is of the same thing in a Step tells it from the next one on a later try.
  if (step && nth === undefined) return null;
  const once = step && writeOf(step, ["notifications", what, key], nth ?? 0);
  await deps.db.transaction(async (tx) => {
    const held = await holdApp(tx, app);
    if (!held) throw refusal("paused");
    if (held.pause) throw refusal("paused", { reason: held.pause });
    if (once && (await receiptOf(tx, once)) !== null) return;
    if (notice && typeof notice.to === "object" && "person" in notice.to)
      await requireReachable(tx, app, notice.to.person);
    const by = caller.person?.id;
    const now = {
      asked: randomUUID(),
      notice: notice && { ...notice, ...(by ? { by } : {}) },
      at: deps.now?.() ?? new Date(),
    };
    await tx
      .insert(workspaceAppNotices)
      .values({ orgId: app.orgId, appId: app.id, key: noticeKey(key), ...now })
      .onConflictDoUpdate({
        target: [workspaceAppNotices.appId, workspaceAppNotices.key],
        // Raised over a resolve that no inbox said yet: that one still ends what was there.
        set: {
          ...now,
          notice: sql`case when ${workspaceAppNotices.notice} is null or ${workspaceAppNotices.notice}->'anew' is not null
            then excluded.notice || '{"anew": true}'::jsonb else excluded.notice end`,
        },
      });
    await enqueue(tx, {
      orgId: app.orgId,
      kind: APP_NOTICE_JOB,
      payload: { appId: app.id, key: noticeKey(key) },
    });
    if (once) await keepReceipt(tx, app.orgId, once, "null");
  });
  deps.wake?.();
  return "null";
}

/** One person by id: of the audience, or approved beyond it. Anyone else is a widening nobody approved (ADR 0401 §3). */
async function requireReachable(tx: Transaction, app: AppRef, userId: string) {
  if (await mayNotify(tx, app, userId)) return;
  const [person] = await tx
    .select({ name: users.name })
    .from(users)
    .innerJoin(
      schema.organizationMembers,
      and(eq(schema.organizationMembers.userId, users.id), eq(schema.organizationMembers.orgId, app.orgId)),
    )
    .where(eq(users.id, userId));
  if (!person) throw refusal("invalid_input", { what: "to: the workspace has no such person" });
  throw refusal("needs_approval", { what: person.name });
}
