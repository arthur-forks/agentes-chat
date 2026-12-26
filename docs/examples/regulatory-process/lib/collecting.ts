/** One document of one client: as many goes at its portal as it takes, with a person's or an agent's help where it asks. */
import { type Ctx, durable, PlatformError, type Step, z } from "@agenteschat/app";
import { wake } from "./cases";
import { atWork, DAY, now } from "./clock";
import {
  AGAIN_MINUTES,
  CHANGED_TWICE,
  DESK_TRIES,
  DESK_WAIT,
  EXTRA_DAYS,
  LINK_CHARS,
  LINKS,
  LOOK_USD,
  LOOK_WAIT,
  VISIT_TIME,
  VISITS_AT_ONCE,
} from "./limits";
import { attempt, type Got, gotOf, type Help, PORTALS, PortalName } from "./portals";
import type { Why } from "./why";

const Its = z.object({ client: z.string(), month: z.string(), paper: PortalName });
type Its = z.infer<typeof Its>;

/** Where a client's documents of a month are. */
export const folderOf = (client: string, month: string) => `clients/${client}/${month}/`;

const open = (ctx: Ctx, { client, paper }: Its) => {
  const { account, keeps } = PORTALS[paper];
  return ctx.needs[paper].open({ account, key: client, ...(keeps && { profile: client }) });
};

async function askedOf(ctx: Ctx, { client, month, paper }: Its) {
  const { rows } = await ctx.sql.exec<{ link: string }>(
    "select link from found where portal = $1 and month = $2",
    ...[paper, month],
  );
  return { month, path: `${folderOf(client, month)}${PORTALS[paper].file}`, link: rows[0]?.link ?? null };
}

/** A new browser, signed in as the client, and one go at the document. */
async function goAt(ctx: Ctx, its: Its) {
  const portal = PORTALS[its.paper];
  try {
    const visit = await open(ctx, its);
    const got = await attempt(portal, visit, await askedOf(ctx, its));
    if (got.is === "raised" && got.why === "password") {
      const said = `${portal.name} no longer takes this password`;
      await ctx.accounts[portal.account].needsReconnect(its.client, said);
    }
    return { visit, got };
  } catch (error) {
    return { visit: null, got: gotOf(error, portal) };
  }
}

/** Whatever breaks for good ends as one more go that failed: nothing here stops for a person to find it Halted. */
const safely = async (does: () => Promise<Got>): Promise<Got> => {
  try {
    return await does();
  } catch (error) {
    if (error instanceof PlatformError && error.code === "step_failed") return { is: "failed", why: "cut_off" };
    throw error;
  }
};

/** One more go in the browser that somebody had, who gets the credit. */
async function goOn(ctx: Ctx, its: Its, page: string, how: Help, link?: string): Promise<Got> {
  const portal = PORTALS[its.paper];
  try {
    const asked = await askedOf(ctx, its);
    const got = await attempt(portal, await ctx.needs[its.paper].resume(page), { ...asked, link: link ?? asked.link });
    return got.is === "got" ? { ...got, how } : got;
  } catch (error) {
    return gotOf(error, portal);
  }
}

/** Nobody helps. A few of them at once: the others wait in line here, and not for a browser with a Step of the app's. */
export const visit = durable({ input: Its, atOnce: { total: VISITS_AT_ONCE } }, (step, its) =>
  safely(() => step.do("go to the portal", { timeout: VISIT_TIME }, async (ctx) => (await goAt(ctx, its)).got)),
);

/**
 * Somebody comes to the page. One at a time, on the clock of the office: a page that waits for a person keeps a browser of
 * the few there are, and a certificate's waits for ten minutes alone. So it is opened anew, once it is its turn.
 */
export const desk = durable({ input: Its, atOnce: { total: 1 } }, (step, its) =>
  safely(async () => {
    const portal = PORTALS[its.paper];
    const opens = await step.do("see when somebody is at work", async (ctx) => atWork(await now(ctx)).toISOString());
    await step.sleepUntil("until somebody is at work", opens);
    const { got, page } = await step.do("open the page", { timeout: VISIT_TIME }, async (ctx) => {
      const { visit, got } = await goAt(ctx, its);
      if (!visit || got.is !== "asks") return { got, page: null };
      const { rows } = await ctx.sql.exec<{ name: string }>("select name from clients where id = $1", its.client);
      const doing = `${portal.name} of ${(rows[0]?.name ?? its.client).slice(0, 200)}: ${got.doing}`;
      return { got, page: await visit.handTo("desk", { doing }) };
    });
    // It didn't ask this time.
    if (!page) return got;
    const { status } = await step.waitFor(page, { timeout: DESK_WAIT });
    if (status === "given_up") return { is: "raised", why: "given_up" };
    if (status !== "done") return { is: "raised", why: "nobody" };
    return step.do("go on where they left it", { timeout: VISIT_TIME }, (ctx) => goOn(ctx, its, page.visit, "person"));
  }),
);

const Link = z.object({
  link: z
    .number()
    .int()
    .min(1)
    .max(LINKS)
    .nullable()
    .describe("The number of the link, or null if none is the document"),
});

/** The names of the links on a page, as people read them. */
async function linksOf(visit: Awaited<ReturnType<typeof open>>) {
  const { rows } = await visit.all("a[href]");
  const names = rows
    .map(({ text }) => text.replace(/\s+/g, " ").trim())
    .filter((name) => name && name.length <= LINK_CHARS);
  return [...new Set(names)].slice(0, LINKS);
}

/**
 * The agent looks at a page that changed, and says which of its links is the document. It answers with a number: what it
 * gives leads nowhere but to a link that is there. The next clients' goes find it by what this one was called.
 */
export const look = durable({ input: Its, atOnce: { total: 1 } }, (step, its) =>
  safely(async () => {
    const portal = PORTALS[its.paper];
    const { got, links, work } = await step.do("open the page that changed", { timeout: VISIT_TIME }, async (ctx) => {
      const { visit, got } = await goAt(ctx, its);
      if (!visit || got.is !== "changed") return { got, links: [], work: null };
      const links = await linksOf(visit);
      if (links.length === 0) return { got, links, work: null };
      const brief = `A page of a portal changed, and an app no longer finds a document on it. You have the page open.

The document is the "${portal.paper}" of ${its.month}, as a PDF. Say which of the links below gives it. Look at the page if their names don't settle it. Press nothing.

If none of them is that document and that month, answer null. A wrong document would go to a client.

The links, as the page names them:

${links.map((name, at) => `[${at + 1}] ${name}`).join("\n")}`;
      const visited = await visit.keep();
      const work = await ctx.needs.helper.assign({ brief, visit: visited, answer: Link, maxCostUsd: LOOK_USD });
      return { got, links, work };
    });
    if (!work) return got.is === "changed" ? { is: "raised", why: "changed" } : got;
    const said = await step.waitFor(work, { timeout: LOOK_WAIT });
    const link = said?.status === "answered" && said.answer.link ? links[said.answer.link - 1] : undefined;
    if (!link || !work.visit) return { is: "raised", why: "changed" };
    const page = work.visit;
    return step.do("take what the agent found", { timeout: VISIT_TIME }, async (ctx): Promise<Got> => {
      const got = await goOn(ctx, its, page, "agent", link);
      if (got.is === "got")
        await ctx.sql.exec(
          "insert into found (portal, month, link) values ($1, $2, $3) on conflict (portal, month) do update set link = $3",
          ...[its.paper, its.month, link],
        );
      return got.is === "changed" ? { is: "raised", why: "changed" } : got;
    });
  }),
);

const HELP = { visit: "go to the portal", desk: "ask somebody to the page", look: "ask the agent which link it is" };

/** Has one of the three do it, and waits. */
async function has(step: Step, who: keyof typeof HELP, its: Its, key: string): Promise<Got> {
  const title = `${its.client}: ${PORTALS[its.paper].name}`;
  const started = await step.do(HELP[who], (ctx) => ctx.durable[who].start(its, { key, title }));
  const ended = await step.waitFor(started, { timeout: "60 days" });
  return ended?.state === "done" ? (ended.result as Got) : { is: "failed", why: "cut_off" };
}

/** What a go that got nothing leaves people to read. */
const whyOf = (got: Exclude<Got, { is: "got" }>): Why =>
  got.is === "asks" ? "captcha" : got.is === "changed" ? "changed" : got.why;

/** Writes down how a go ended, unless somebody did something about the document meanwhile. True: there is another. */
async function keep(ctx: Ctx, its: Its & { turn: number }, until: string, got: Got, minutes: number | null) {
  const { client, month, paper, turn } = its;
  const at = await now(ctx);
  const isOver = minutes !== null && at.getTime() + minutes * 60_000 > new Date(until).getTime();
  const goesOn = minutes !== null && !isOver;
  const stands =
    got.is === "got"
      ? ["got", null, got.how ?? "itself", got.path, got.size]
      : [goesOn ? "open" : "hand", isOver ? "time" : whyOf(got), null, null, null];
  const { count } = await ctx.sql.exec(
    `update papers set state = $5, why = $6, how = $7, path = $8, size = $9, tries = tries + 1, changed_at = $10
    where client = $1 and month = $2 and paper = $3 and turn = $4 and state = 'open'`,
    ...[client, month, paper, turn, ...stands, at],
  );
  if (count > 0 && !goesOn) await wake(ctx, client, month);
  return count > 0 && goesOn;
}

/** From the first go to the file, or to a person. */
export const paper = durable(
  // A mended portal reaches what is in flight: each go is an execution of its own, on the Version that is live by then.
  { input: Its.extend({ turn: z.number().int() }), moves: true },
  async (step, { turn, ...its }) => {
    const until = await step.do("see how long it has", async (ctx) => {
      const { rows } = await ctx.sql.exec<{ due: string }>("select due from months where month = $1", its.month);
      const due = new Date(rows[0]?.due ?? 0).getTime();
      return new Date(Math.max(due, (await now(ctx)).getTime() + EXTRA_DAYS * DAY)).toISOString();
    });
    let [failures, changes, asked] = [0, 0, 0];
    for (let round = 1; ; round++) {
      const key = `${its.client} ${its.month} ${its.paper} ${turn}.${round}`;
      let got = await has(step, "visit", its, key);
      if (got.is === "changed" && ++changes === CHANGED_TWICE) got = await has(step, "look", its, key);
      if (got.is === "asks") {
        got = await has(step, "desk", its, key);
        // Nobody came, or it asks again: another time, up to a point.
        const [isAsked, isAlone] = [got.is === "asks", got.is === "raised" && got.why === "nobody"];
        if ((isAsked || isAlone) && ++asked < DESK_TRIES)
          got = { is: "later", why: isAsked ? "captcha" : "nobody", minutes: 60 };
      }
      // Null: there is no other go.
      let minutes: number | null = null;
      if (got.is === "later") minutes = got.minutes;
      if (got.is === "failed" || got.is === "changed") minutes = AGAIN_MINUTES[failures++] ?? null;
      const goesOn = await step.do("write down how it went", (ctx) => keep(ctx, { ...its, turn }, until, got, minutes));
      if (!goesOn || minutes === null) return got.is;
      await step.sleep("before the next go", minutes * 60_000);
    }
  },
);
