/** What an app's code asks of its Listeners (`ctx.listeners`), and what a copy says as it runs (ADR 0407 §1, §5). */
import {
  type AnswerWhole,
  APP_ANSWER_DEPTH,
  APP_LISTENER_ASK_MS,
  APP_LISTENER_KEY_CHARS,
  APP_LISTENER_MESSAGE_BYTES,
  APP_LISTENER_STATUS_CHARS,
  APP_LOG_BYTES,
  APP_NAME_CHARS,
  checkedLogs,
  nestsPast,
} from "@agenteschat/adapters";
import { readCapped } from "@agenteschat/adapters/read-capped";
import { and, type Database, eq } from "@agenteschat/db";
import { z } from "zod";
import type { AppAccounts } from "../accounts/service";
import type { AppAsking } from "../ask";
import type { AppRef } from "../database";
import { refusal } from "../database/answers";
import { fitWords } from "../said";
import { requireApproved } from "../tests/reach";
import type { AppListenerDoor } from "./door";
import type { CopyRef } from "./holds";
import { clock, listeners, oneLine } from "./state";

const keyOf = { name: z.string().min(1).max(APP_NAME_CHARS), key: z.string().min(1).nullable() };
const which = z.object(keyOf);
const message = z.object({ ...keyOf, message: z.json() });
const answered = z.union([
  z.object({ ok: z.literal(true), value: z.json() }),
  z.object({ ok: z.literal(false), appCode: z.string(), message: z.string() }),
  z.object({ ok: z.literal(false), tooLarge: z.literal(true) }),
  z.object({ ok: z.literal(false), stopping: z.literal(true) }),
  z.object({ ok: z.literal(false) }),
]);

const WORD_BYTES = 8 * APP_LISTENER_KEY_CHARS;
/** Written as JSON inside JSON nothing grows by more than this. */
const AROUND_BYTES = 4096;

/** What is asked, as JSON. Undefined: it is none. */
async function asked(request: Request, most: number): Promise<unknown> {
  const body = await readCapped(new Response(request.body), most);
  if (!body) throw refusal("message_too_large");
  const text = new TextDecoder().decode(body);
  // Two more for what is around a message.
  if (nestsPast(text, APP_ANSWER_DEPTH + 2)) throw refusal("message_too_large", { reason: "depth" });
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Null: no `ctx` of ours asks this. */
export async function answerListeners(
  deps: { door: AppListenerDoor; db: Database; accounts?: Pick<AppAccounts, "said" | "clean"> | null },
  app: AppRef,
  asking: AppAsking,
  what: string,
  request: Request,
  whole: AnswerWhole,
): Promise<Response | null> {
  const { door } = deps;
  if (what === "start" || what === "stop") {
    if (asking.readOnly) throw refusal("read_only");
    const given = which.safeParse(await asked(request, WORD_BYTES + AROUND_BYTES));
    if (!given.success) return null;
    const key = checkedKey(given.data);
    if (what === "stop") await door.stop(app, key);
    else {
      await requireApproved(deps.db, app, "listener", key.name);
      await door.start(app, key, asking.caller.person?.id);
    }
    return Response.json(null);
  }
  if (what === "send") {
    if (asking.readOnly) throw refusal("read_only");
    const given = message.safeParse(await asked(request, APP_LISTENER_MESSAGE_BYTES + WORD_BYTES + AROUND_BYTES));
    if (!given.success) return null;
    const text = JSON.stringify(given.data.message);
    if (Buffer.byteLength(text) > APP_LISTENER_MESSAGE_BYTES) throw refusal("message_too_large");
    const key = checkedKey(given.data);
    return whole(async () => JSON.stringify(await door.send(app, key, text, request.signal)));
  }
  const { copy } = app;
  return copy ? answerCopy(deps, { ...app, copy }, asking, what, request) : null;
}

const checkedKey = ({ name, key }: { name: string; key: string | null }) => {
  if (key && key.length > APP_LISTENER_KEY_CHARS) throw refusal("limit_reached", { what: "listener_key" });
  return { name, key: key ?? "" };
};

/** What only a copy asks, of itself. */
async function answerCopy(
  deps: Parameters<typeof answerListeners>[0],
  app: AppRef & { copy: CopyRef },
  asking: AppAsking,
  what: string,
  request: Request,
): Promise<Response | null> {
  const { db, door, accounts } = deps;
  const { copy } = app;
  const mailbox = door.mailbox(copy);
  if (!mailbox) return null;
  const its = and(
    eq(listeners.id, copy.id),
    eq(listeners.generation, copy.generation),
    eq(listeners.holder, door.holder),
  );
  switch (what) {
    case "up":
      await db
        .update(listeners)
        .set({ upAt: await clock(door, db) })
        .where(its);
      return Response.json(null);
    case "status": {
      const given = z.object({ text: z.string() }).safeParse(await asked(request, AROUND_BYTES * 4));
      if (!given.success) return null;
      const [text] = await fitWords({ accounts }, app, asking, [given.data.text]);
      await db
        .update(listeners)
        .set({ status: oneLine(text, APP_LISTENER_STATUS_CHARS) })
        .where(its);
      return Response.json(null);
    }
    case "log": {
      const given = z.object({ lines: z.unknown() }).safeParse(await asked(request, 6 * APP_LOG_BYTES + AROUND_BYTES));
      if (!given.success) return null;
      const said = { ok: true, value: null, logs: checkedLogs(given.data.lines) } as const;
      const clean = (await accounts?.clean(app, asking, said)) ?? said;
      door.logs.note(app, copy.id, await clock(door, db), clean.logs);
      return Response.json(null);
    }
    case "messages": {
      const next = await mailbox.next(APP_LISTENER_ASK_MS, request.signal);
      if (!next) return new Response(null, { status: 204 });
      return new Response(`{"id":${JSON.stringify(next.id)},"message":${next.message}}`);
    }
    case "answer": {
      const given = z
        .object({ id: z.string(), answered })
        .safeParse(await asked(request, APP_LISTENER_MESSAGE_BYTES + AROUND_BYTES));
      if (!given.success) return null;
      const { id, answered: how } = given.data;
      if ("tooLarge" in how) mailbox.refuse(id, "answer_too_large");
      else if ("stopping" in how) mailbox.refuse(id, "stopping");
      else mailbox.answer(id, how);
      return Response.json(null);
    }
    default:
      return null;
  }
}
