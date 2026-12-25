/** The one connection of a paired phone, for as long as the app is live: it pairs, takes in what is said, and hands over. */
import { AppError, listener, z } from "@agenteschat/app";
import { parseMediaConnResponse } from "zapo-js/media";
import { proto } from "zapo-js/proto";
import { tellDuty } from "../duty";
import { startFetching } from "../fetching";
import { keeping, keepingStatuses, type NewMessage, type NewStatus } from "../incoming";
import { tellWriters } from "../outgoing";
import { hangUp, openClient } from "./client";
import { takeInHistory } from "./history";
import type { Statement } from "./kept";
import { isOurs, letGo, tellConnected } from "./pairing";
import { asRow, digitsOf, lidOf } from "./reading";

/** How long WhatsApp takes a code. */
const CODE_MS = 180_000;
/**
 * A copy that can't reach WhatsApp at all goes on trying for this long, which is long enough not to count as a failure. Else
 * an outage of a minute would be five of them in a row, and the inbox would stand still until a person started it again. A
 * connection that WhatsApp did take and then closed ends the copy.
 */
const TRIES_MS = 6 * 60_000;
const DIAL_AGAIN_MS = 30_000;
/** From the code typed on the phone until WhatsApp lets the new device in. */
const LET_IN_MS = 60_000;
/** Of a connection that ended, until the library says why. */
const WHY_MS = 1_000;
const HISTORY_AGAIN_MS = 60_000;
const NOBODY = "Nobody typed the code on the phone in time";

/** What the app's other code asks of the connection. */
const Asked = z.union([
  z.object({ send: z.object({ id: z.string(), to: z.string(), message: z.string() }) }),
  z.object({ upload: z.literal(true) }),
  // Whether anybody is there (`untilStopped`).
  z.object({ isThere: z.literal(true) }),
]);
type Row =
  | { message: NewMessage }
  | { status: NewStatus }
  | { notice: { phone: string; id: string; notice: string } }
  /** Of the phone itself, such as that it is connected. */
  | { statement: Statement };

function written(rows: Row[]): Statement[] {
  const notices = rows.flatMap((row) => ("notice" in row ? [row.notice] : []));
  return [
    ...rows.flatMap((row) => ("statement" in row ? [row.statement] : [])),
    ...keeping(rows.flatMap((row) => ("message" in row ? [row.message] : []))),
    ...keepingStatuses(rows.flatMap((row) => ("status" in row ? [row.status] : []))),
    ...(notices.length > 0
      ? [
          [
            `insert into phone_history (phone, id, notice)
            select phone, id, notice from jsonb_to_recordset($1::jsonb) as h (phone bigint, id text, notice text)
            on conflict do nothing`,
            JSON.stringify(notices),
          ] satisfies Statement,
        ]
      : []),
  ];
}

export const line = listener({ keyed: true }, async (ctx, run) => {
  const over = Promise.withResolvers<void>();
  over.promise.catch(() => {});
  /** Fires with whatever ends this copy, whether somebody stopped it or it failed. */
  const ending = new AbortController();
  let send: ((asked: Exclude<z.infer<typeof Asked>, { isThere: true }>) => Promise<unknown>) | null = null;
  run.onMessage(async (message) => {
    const asked = Asked.parse(message);
    if ("isThere" in asked) return true;
    if (!send) throw new AppError("not_connected", "The phone's connection is starting");
    return send(asked);
  });

  const { rows } = await ctx.sql.exec<{ id: string; number: string; told: boolean; paired_at: string | null }>(
    "select id, number, told, paired_at from phones where number = $1 and state in ('asked', 'paired')",
    run.key.slice(1),
  );
  const [its] = rows;
  if (!its) return run.stop("Nobody asked to pair this number");
  // Somebody disconnected it while the app was stopped: `onChange` signs it out.
  if (its.told && !(await isOurs(ctx, run.key))) return run.stop("Somebody disconnected this number");

  let [isOpen, isPairing, isDown, isEnding] = [false, false, false, false];
  /** When WhatsApp gave the code that is on the page. */
  let askedAt = 0;
  let closing: ReturnType<typeof setTimeout> | undefined;
  let pairedAt = its.paired_at ? new Date(its.paired_at) : null;
  const say = (statement: Statement) => opened.kept.add({ statement });
  const opened = await openClient(ctx, its.id, written, (code) => {
    // Once the code was typed WhatsApp hangs up, and the library dials again as the device it is by then.
    if (isPairing || isEnding || run.signal.aborted) return;
    if (isOpen) {
      isOpen = false;
      // The library may still say why.
      closing = setTimeout(() => failed(new AppError("closed", `WhatsApp closed the connection (${code})`)), WHY_MS);
      return;
    }
    // The code went with the connection it was asked on.
    if (askedAt > 0)
      return void givesUp(
        Date.now() - askedAt > CODE_MS * 0.8 ? NOBODY : "WhatsApp closed the connection before the code was typed",
      );
    if (isDown) return;
    isDown = true;
    run.status("WhatsApp can't be reached. It is tried again by itself");
    say(["update phones set down_since = coalesce(down_since, now()) where id = $1", its.id]);
  });
  const { client, kept, credentials } = opened;
  kept.onBroken((error) => over.reject(error));
  const failed = (error: unknown) => over.reject(error);
  /** While it is being paired somebody waits at the page: they are told, and may ask again. */
  const givesUp = (why: string) => {
    if (isEnding) return;
    isEnding = true;
    return letGo(ctx, its.id, why).then(() => run.stop(why), failed);
  };
  const own = () => [digitsOf(credentials()?.meJid), lidOf(credentials()?.meLid)];

  let again: ReturnType<typeof setTimeout> | undefined;
  let taking: Promise<void> | null = null;
  const takeIn = () => {
    if (taking || ending.signal.aborted || !pairedAt) return;
    clearTimeout(again);
    const whom = { own: own(), phone: its.number, pairedAt };
    const learns = {
      tokens: (records: Parameters<typeof opened.store.privacyToken.upsertBatch>[0]) =>
        opened.store.privacyToken.upsertBatch(records),
      kept: () => kept.settled(),
    };
    taking = takeInHistory(ctx, its.id, whom, learns, ending.signal)
      .then(async (left) => {
        await tellDuty(ctx);
        if (left && !ending.signal.aborted) again = setTimeout(takeIn, HISTORY_AGAIN_MS);
      })
      .catch((error) => over.reject(error))
      .finally(() => {
        taking = null;
      });
  };

  // What follows from what was kept. `leftBehind` does whatever of it wasn't done.
  const later = (what: Promise<unknown>) =>
    void what.catch((error) => console.warn("a message was kept, and something after it wasn't done", error));
  client.on("message", (event) => {
    const notice = event.message?.protocolMessage?.historySyncNotification;
    if (notice && event.key.id) {
      const bytes = proto.Message.HistorySyncNotification.encode(notice).finish();
      const row = { phone: its.id, id: event.key.id, notice: Buffer.from(bytes).toString("base64") };
      return kept.add({ notice: row }, () => {
        // One that comes while another is taken in is seen by the same look.
        if (taking) void taking.then(takeIn);
        else takeIn();
      });
    }
    const message = asRow(event, own());
    if (!message) return;
    kept.add({ message: { ...message, phone: its.number } }, () => {
      if (message.kind) later(startFetching(ctx, [message.wamid]));
      later(tellDuty(ctx));
    });
  });
  client.on("receipt", ({ status, fromSelfDevice, messageIds }) => {
    if (fromSelfDevice || status === "inactive") return;
    const state = status === "played" ? "read" : status;
    for (const wamid of messageIds) kept.add({ status: { wamid, tag: null, state, problem: null } });
    kept.afterwards(() => later(tellWriters(ctx, "m.wamid = any($1)", messageIds)));
  });

  let timer: ReturnType<typeof setTimeout> | undefined;
  const ask = async () => {
    askedAt = Date.now();
    clearTimeout(timer);
    timer = setTimeout(givesUp, CODE_MS, NOBODY);
    const code = await client.auth.requestPairingCode(its.number);
    run.status("Waits for the code to be typed on the phone");
    say(["update phones set code = $2, code_until = $3 where id = $1", its.id, code, new Date(Date.now() + CODE_MS)]);
  };
  const noCode = (error: Error) => {
    console.warn("WhatsApp gave no code", error.message.replace(/\d{5,}/g, "…"));
    return givesUp("WhatsApp gave no code for this number");
  };
  client.on("auth_qr", () => {
    // It offers a new picture to scan every so often. The code goes with the first.
    if (askedAt === 0) ask().catch(noCode);
  });
  client.on("auth_pairing_required", () => void ask().catch(noCode));
  client.on("auth_paired", () => {
    isPairing = true;
    clearTimeout(timer);
    timer = setTimeout(() => failed(new AppError("not_let_in", "WhatsApp didn't let the new device in")), LET_IN_MS);
    pairedAt = new Date();
    say(["update phones set state = 'paired', code = null, paired_at = $2 where id = $1", its.id, pairedAt]);
    run.status("Paired. Its history is on the way");
  });
  client.on("connection", ({ status, reason, isLogout }) => {
    if (isEnding) return;
    if (isLogout) {
      const why = "The phone removed this app from its linked devices";
      isEnding = true;
      // The keys go last: a copy cut off before that is told the same by WhatsApp, and says it again.
      ctx.accounts.phone
        .needsReconnect(run.key, why)
        .then(() => letGo(ctx, its.id, why))
        .then(() => run.stop(why), failed);
      return;
    }
    if (status === "close") {
      if (reason === "client_disconnected") return;
      const isElsewhere = reason === "stream_error_replaced";
      const why = isElsewhere ? "Something else signed in as this device" : `WhatsApp ended it (${reason})`;
      return over.reject(new AppError("closed", why));
    }
    if (!credentials()?.meJid) return;
    clearTimeout(timer);
    [isOpen, isPairing, isDown] = [true, false, false];
    pairedAt ??= new Date();
    // Said here again, for a copy that was cut off after the keys were kept and before this was.
    say([
      `update phones set state = 'paired', code = null, down_since = null, name = $2, paired_at = coalesce(paired_at, $3)
      where id = $1 and state <> 'leaving'`,
      ...[its.id, credentials()?.pushName ?? null, pairedAt],
    ]);
    run.status("Connected");
    if (!its.told)
      kept
        .settled()
        .then(() => tellConnected(ctx, its.id, run.key))
        .then((isOurs) => {
          if (!isOurs) run.stop("Somebody disconnected this number");
        })
        .catch(failed);
    takeIn();
  });

  send = async (what) => {
    if (!isOpen) throw new AppError("not_connected", "The phone's connection is away for a moment");
    if ("upload" in what) {
      const { auth, hosts } = await client.lowlevel
        .query({
          tag: "iq",
          attrs: { to: "s.whatsapp.net", type: "set", xmlns: "w:m" },
          content: [{ tag: "media_conn", attrs: {} }],
        })
        .then((node) => parseMediaConnResponse(node, Date.now()));
      return { auth, hosts: hosts.map(({ hostname }) => hostname) };
    }
    const { id, to, message } = what.send;
    try {
      await client.message.send(to, proto.Message.decode(Buffer.from(message, "base64")), { id });
      return { taken: true };
    } catch (error) {
      const { message: words } = error as Error;
      // It has heard it, and won't have it.
      const refused = /^negative publish ack/.test(words);
      if (refused) console.warn("WhatsApp refused a message", words.replace(/\d{5,}/g, "…"));
      throw new AppError(
        refused ? "refused" : "no_answer",
        refused ? "WhatsApp refused it" : "WhatsApp didn't confirm it",
      );
    }
  };

  const until = setTimeout(() => {
    if (!isDown) return;
    if (pairedAt) over.reject(new AppError("away", "WhatsApp couldn't be reached"));
    else void givesUp("WhatsApp couldn't be reached");
  }, TRIES_MS);
  const leave = () => over.resolve();
  if (run.signal.aborted) leave();
  run.signal.addEventListener("abort", leave, { once: true });
  let next: ReturnType<typeof setTimeout> | undefined;
  const dial = (): Promise<void> =>
    client.connect().catch(() => {
      // The gate has told of it.
      if (!isEnding) next = setTimeout(dial, DIAL_AGAIN_MS);
    });
  // Until another copy is connected, for the page. Whoever stopped it may be long in starting it.
  let isAway = true;
  try {
    void dial();
    await over.promise;
    isAway = run.signal.reason === "person";
  } finally {
    [isOpen, isEnding] = [false, true];
    for (const one of [until, timer, again, next, closing]) clearTimeout(one);
    ending.abort();
    // Before the socket is closed: from then on the library drops what it is reading.
    await kept.seal();
    await hangUp(client);
    await taking;
    if (isAway)
      await ctx.sql
        .exec("update phones set down_since = coalesce(down_since, now()) where id = $1 and state = 'paired'", its.id)
        .catch(() => {});
    await opened.close().catch(() => {});
  }
});
