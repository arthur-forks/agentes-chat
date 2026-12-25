/** The account a phone is, from the number somebody types until it is signed out. */
import { AppError, account, type Ctx, held, mutation, PlatformError, z } from "@agenteschat/app";
import { hangUp, openClient } from "./client";

export const phoneKey = (number: string) => `+${number}`;

/** Whether people see it as an account of the app: from `connected` until somebody disconnects it. */
export async function isOurs(ctx: Ctx, key: string) {
  return (await ctx.accounts.phone.list()).some((one) => one.key === key);
}

const LOOK_MS = 500;
/** A copy has ten seconds to end once it is stopped. */
const ENDS_MS = 15_000;
const SIGN_OUT_MS = 25_000;

/** Two connections of one device put each other out, so this waits until the Listener's is gone. */
async function untilStopped(ctx: Ctx, key: string) {
  await ctx.listeners.phone.stop(key);
  for (const since = Date.now(); Date.now() - since < ENDS_MS; ) {
    const is = await ctx.listeners.phone.send(key, { isThere: true }).then(
      () => "running",
      (error) => (error instanceof PlatformError ? error.code : "running"),
    );
    if (is === "not_running" || is === "paused") return;
    await new Promise((done) => setTimeout(done, LOOK_MS));
  }
  throw new AppError("still_connected", "Its connection didn't end in time");
}

/** Takes this app off the phone's linked devices. Throws where WhatsApp didn't say that it is. */
async function signOut(ctx: Ctx, phone: string) {
  const over = Promise.withResolvers<void>();
  const { client, kept, credentials, close } = await openClient<never>(
    ctx,
    phone,
    () => [],
    () => {},
  );
  kept.onBroken(over.reject);
  // It never got as far as having a device there.
  if (!credentials()?.meJid) return close();
  const timer = setTimeout(over.reject, SIGN_OUT_MS, new AppError("away", "WhatsApp couldn't be reached"));
  client.on("connection", ({ status, isLogout, reason }) => {
    // The phone did it already.
    if (isLogout) return over.resolve();
    if (status === "open") return void client.logout().then(over.resolve, over.reject);
    over.reject(new AppError("closed", `WhatsApp ended the connection (${reason})`));
  });
  client.connect().catch(over.reject);
  try {
    await over.promise;
  } finally {
    clearTimeout(timer);
    await hangUp(client);
    await close().catch(() => {});
  }
}

/**
 * Safe to do again, from wherever the last time broke off. One that somebody pairs since, after the last time failed, is
 * another, which this leaves alone: nobody was told yet that it is signed in.
 */
async function leave(ctx: Ctx, key: string) {
  const { rows } = await ctx.sql.exec<{ id: string }>(
    `update phones set state = 'leaving', code = null
    where number = $1 and (state = 'leaving' or (state = 'paired' and told)) returning id`,
    key.slice(1),
  );
  const [its] = rows;
  if (!its) return;
  await untilStopped(ctx, key);
  await signOut(ctx, its.id);
  await ctx.sql.exec("delete from phones where id = $1", its.id);
}

export const phoneAccount = account({
  scope: "app",
  // By its number: the page itself can disconnect one of many, and while there is none nothing runs.
  many: true,
  // Where it speaks, and where files are.
  hosts: ["web.whatsapp.com", "*.whatsapp.net", "*.cdn.whatsapp.net"],
  auth: held(),
  reconnectAt: "/setup/phone",
  onChange: async (ctx, { key, state }) => {
    if (state !== "disconnected" && state !== "removed") return;
    // Paired again meanwhile.
    if (await isOurs(ctx, key)) return;
    await leave(ctx, key);
  },
});

/** The phone let this app go, or nobody typed the code: its keys open nothing any more. */
export async function letGo(ctx: Ctx, phone: string, why: string) {
  await ctx.sql.batch([
    ["update phones set state = 'over', code = null, problem = $2 where id = $1 and state <> 'leaving'", phone, why],
    ["delete from phone_keys where phone = $1", phone],
  ]);
}

/** Tells the platform that the phone is signed in. False: somebody disconnected it meanwhile, and that is seen to. */
export async function tellConnected(ctx: Ctx, phone: string, key: string): Promise<boolean> {
  await ctx.accounts.phone.connected(key, { as: key });
  const { rows } = await ctx.sql.exec(
    "update phones set told = true where id = $1 and state = 'paired' returning id",
    phone,
  );
  // Its account came after the one that they disconnected.
  if (rows.length === 0) await ctx.accounts.phone.remove(key);
  return rows.length > 0;
}

const mayChange = (ctx: Ctx) => {
  if (ctx.caller.person?.level !== "edit")
    throw new AppError("not_yours_to_change", "Ask someone who may change this app to do this.");
};

export const phone = {
  pair: mutation(
    {
      title: "Pair a phone",
      description:
        "Asks WhatsApp for a code that somebody types on the phone, which makes this app a linked device of it",
      input: z.object({ number: z.string().max(40).describe("With its country's code, such as +44 7700 900123") }),
      agents: false,
    },
    async (ctx, { number }) => {
      mayChange(ctx);
      const digits = number.replace(/[\s()+.\-/]/g, "").replace(/^00/, "");
      if (!/^[1-9]\d{6,14}$/.test(digits))
        throw new AppError("not_a_number", "Write the number with its country's code, such as +44 7700 900123.");
      const [, made] = await ctx.sql.batch([
        ["delete from phones where state = 'over'"],
        ["insert into phones (number) values ($1) on conflict do nothing returning id", digits],
      ]);
      if (made?.rows.length === 0)
        throw new AppError("one_already", "A phone is paired already, or about to be. Disconnect it first.");
      const key = phoneKey(digits);
      // One that let this app go before, in whose place this one is.
      for (const one of await ctx.accounts.phone.list()) if (one.key !== key) await ctx.accounts.phone.remove(one.key);
      await ctx.listeners.phone.start(key);
    },
  ),
  unpair: mutation(
    {
      title: "Disconnect the phone",
      description: "Takes this app off the phone's linked devices. The conversations stay in the inbox.",
      input: z.object({}),
      agents: false,
    },
    async (ctx) => {
      mayChange(ctx);
      const [gone, there] = await ctx.sql.batch([
        ["delete from phones where state in ('asked', 'over') returning number"],
        ["select id, number from phones where state = 'paired'"],
      ]);
      for (const { number } of (gone?.rows ?? []) as { number: string }[]) {
        await ctx.listeners.phone.stop(phoneKey(number));
        if (await isOurs(ctx, phoneKey(number))) await ctx.accounts.phone.remove(phoneKey(number));
      }
      const [its] = (there?.rows ?? []) as { id: string; number: string }[];
      if (!its) return;
      const key = phoneKey(its.number);
      // Paired, and WhatsApp hasn't let the new device in yet.
      if (!(await isOurs(ctx, key))) await tellConnected(ctx, its.id, key);
      // The rest is `onChange`'s, as for one that somebody disconnects outside this app's page. What is said here is for
      // whoever looks meanwhile.
      await ctx.accounts.phone.remove(key);
      await ctx.sql.exec("update phones set state = 'leaving' where id = $1", its.id);
    },
  ),
  forget: mutation(
    {
      title: "Forget the phone",
      description: "For a phone that couldn't be signed out, once somebody removed this app on the phone itself",
      input: z.object({}),
      agents: false,
    },
    async (ctx) => {
      mayChange(ctx);
      await ctx.sql.exec("delete from phones where state = 'leaving'");
    },
  ),
};
