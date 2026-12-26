/** The email of a client's month: a draft in the mailbox of whoever looks after the client. The app never sends one. */
import { AppError, type Ctx, PlatformError } from "@agenteschat/app";
import { now } from "./clock";
import { folderOf } from "./collecting";
import { subject, text } from "./letter";
import { DRAFTING_MINUTES } from "./limits";
import type { MailWhy } from "./why";

const API = "https://gmail.googleapis.com";

type Case = Record<"client" | "month", string>;
type Mail = Record<"name" | "email" | "zip", string> & {
  keeper: string | null;
  is_attached: boolean;
  papers: string[];
  draft: string | null;
};

const encoder = new TextEncoder();
const base64 = (bytes: Uint8Array) => Buffer.from(bytes).toString("base64");
/** In a header, any words: 45 bytes at most in each part, as the standard has it. */
function encoded(words: string) {
  const parts: string[] = [];
  let part = "";
  for (const letter of words.replace(/[\r\n]+/g, " ")) {
    if (encoder.encode(part + letter).length > 45) {
      parts.push(part);
      part = "";
    }
    part += letter;
  }
  return [...parts, part].map((some) => `=?UTF-8?B?${base64(encoder.encode(some))}?=`).join("\r\n ");
}
/** Lines of 76, as an email has them. */
const inLines = (some: string) => some.replace(/.{76}/g, "$&\r\n");

/** The whole email as a stream, its attachment never held: 57 bytes make a line of it. */
async function* written(
  { client, month }: Case,
  { name, email, papers }: Mail,
  id: string,
  attached: AsyncIterable<Uint8Array> | null,
) {
  const border = `=_${id.replace(/\W/g, "_")}`;
  yield `To: ${encoded(name)} <${email}>\r\nSubject: ${encoded(subject(name, month))}\r\nMessage-ID: <${id}>\r\n`;
  yield `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${border}"\r\n\r\n`;
  yield `--${border}\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n`;
  yield `${inLines(base64(encoder.encode(text({ name, month, papers, isAttached: attached !== null }))))}\r\n`;
  if (attached) {
    yield `--${border}\r\nContent-Type: application/zip\r\nContent-Transfer-Encoding: base64\r\n`;
    yield `Content-Disposition: attachment; filename="${client}-${month}.zip"\r\n\r\n`;
    let rest = new Uint8Array();
    for await (const some of attached) {
      const bytes = new Uint8Array(rest.length + some.length);
      bytes.set(rest);
      bytes.set(some, rest.length);
      const whole = bytes.length - (bytes.length % 57);
      if (whole > 0) yield `${inLines(base64(bytes.subarray(0, whole))).replace(/\r\n$/, "")}\r\n`;
      rest = bytes.slice(whole);
    }
    if (rest.length > 0) yield `${inLines(base64(rest))}\r\n`;
  }
  yield `--${border}--\r\n`;
}

async function mailOf(ctx: Ctx, { client, month }: Case): Promise<Mail> {
  const { rows } = await ctx.sql.exec<Mail>(
    `select c.name, c.email, c.keeper, s.zip, s.is_attached, s.draft,
      array(select paper from papers p where p.client = c.id and p.month = s.month and p.state = 'got' order by paper) as papers
    from cases s join clients c on c.id = s.client where s.client = $1 and s.month = $2`,
    ...[client, month],
  );
  const mail = rows[0];
  if (!mail?.zip) throw new AppError("not_ready", "The documents of this client aren't packed yet");
  return mail;
}

/**
 * Makes the draft, once, however many press for it at the same time. `person`: whoever pressed, in their own mailbox. Else
 * the client's keeper, who has to let the app use theirs while they are away. Answers why there is none, or null.
 */
export async function makeDraft(ctx: Ctx, its: Case, person?: string): Promise<MailWhy | null> {
  // The app's own next try takes up what the one before it left. A person's that was cut off is let go of after a while.
  const by = person ? crypto.randomUUID() : "app";
  const at = await now(ctx);
  const { count } = await ctx.sql.exec(
    `update cases set drafting = $3, drafting_at = $4 where client = $1 and month = $2
      and zip is not null and (drafting is null or drafting = $3 or drafting_at < $5)`,
    ...[its.client, its.month, by, at, new Date(at.getTime() - DRAFTING_MINUTES * 60_000)],
  );
  const mail = await mailOf(ctx, its);
  if (count === 0)
    throw new AppError("being_made", "Somebody else is making this draft right now. Look again in a minute");
  try {
    return mail.draft ? null : await draftIn(ctx, its, mail, person);
  } finally {
    await ctx.sql.exec(
      "update cases set drafting = null where client = $1 and month = $2 and drafting = $3",
      ...[its.client, its.month, by],
    );
  }
}

async function draftIn(ctx: Ctx, its: Case, mail: Mail, person?: string): Promise<MailWhy | null> {
  const { client, month } = its;
  const keeper = person ?? mail.keeper;
  const say = async (why: MailWhy) => {
    await ctx.sql.exec("update cases set mail_why = $3 where client = $1 and month = $2", client, month, why);
    return why;
  };
  if (!keeper) return say("nobody");
  let token: string;
  try {
    ({ token } = await (person ? ctx.accounts.mail.get() : ctx.accounts.mail.get({ person: keeper })));
  } catch (error) {
    const isTheirs =
      error instanceof PlatformError && ["not_lent", "not_bound", "needs_reconnect"].includes(error.code);
    if (person || !isTheirs) throw error;
    return say("not_lent");
  }
  // Another name for another set of documents, so that what was drafted before is never taken for this one.
  const id = `${client}.${month}.${mail.papers.join(".")}@monthly-documents.invalid`;
  const draft = (await draftOf(ctx, token, id)) ?? (await upload(ctx, token, its, mail, id));
  await ctx.sql.exec(
    "update cases set draft = $3, drafted_by = $4, mail_why = null where client = $1 and month = $2",
    ...[client, month, draft, keeper],
  );
  return null;
}

/** One that a try before this one made, whose answer never came. */
async function draftOf(ctx: Ctx, token: string, id: string): Promise<string | null> {
  const asked = new URLSearchParams({ q: `rfc822msgid:${id}`, maxResults: "1" });
  const headers = { authorization: `Bearer ${token}` };
  const answer = await fetch(`${API}/gmail/v1/users/me/drafts?${asked}`, { headers, signal: ctx.signal });
  if (!answer.ok) throw new Error(`The mailbox answered ${answer.status} as it was asked for the draft`);
  const { drafts } = (await answer.json()) as { drafts?: { id: string }[] };
  return drafts?.[0]?.id ?? null;
}

async function upload(ctx: Ctx, token: string, its: Case, mail: Mail, id: string): Promise<string> {
  const path = `${folderOf(its.client, its.month)}draft.eml`;
  // Opened here: whatever pulls the stream is no longer in the call, and a file is only opened in one.
  const parts = written(its, mail, id, mail.is_attached ? await ctx.files.read(mail.zip) : null);
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      const { value, done } = await parts.next();
      if (done) controller.close();
      else controller.enqueue(encoder.encode(value));
    },
  });
  await ctx.files.write(path, stream);
  try {
    const answer = await ctx.files.send(`${API}/upload/gmail/v1/users/me/drafts?uploadType=media`, {
      headers: { authorization: `Bearer ${token}` },
      body: { file: path, type: "message/rfc822" },
      signal: ctx.signal,
    });
    if (!answer.ok) throw new Error(`The mailbox answered ${answer.status} as it was given the draft`);
    return ((await answer.json()) as { id: string }).id;
  } finally {
    await ctx.files.delete(path);
  }
}

/** Whose mailbox it is, as they connect it. */
export async function mailbox(ctx: Ctx) {
  const { token } = await ctx.accounts.mail.get();
  const headers = { authorization: `Bearer ${token}` };
  const answer = await fetch(`${API}/gmail/v1/users/me/profile`, { headers, signal: ctx.signal });
  if (!answer.ok) throw new Error(`Gmail answered ${answer.status}`);
  return { as: ((await answer.json()) as { emailAddress: string }).emailAddress };
}
