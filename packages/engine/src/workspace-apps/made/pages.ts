/** A wiki page an app makes, changes and deletes (ADR 0409 §9). It wakes nobody: no mention in it is read by anyone. */
import { and, eq, isNull, schema, sql, type Transaction } from "@agenteschat/db";
import { enqueueIndex } from "../../search";
import {
  addVersion,
  announce,
  claimLinks,
  cleanBody,
  cleanFolder,
  cleanTags,
  cleanTitle,
  freeSlug,
  keepSlashes,
  OPEN,
  type PageRow,
  placement,
  readersAs,
  summaryOf,
} from "../../wiki";
import { syncWikiLinks, wikiSlug } from "../../wiki-links";
import { NotTaken } from "../app-files/path";
import type { AppRef } from "../database";
import { keepReceipt } from "../executions/state";
import type { AppPlacesDeps } from "../places/ask";
import { audienceNow, chosenPeople, sharingOf } from "./audience";
import { madeBySql } from "./author";
import { auditMade, beginMaking, type Making, made, NoSuchMade, ownMade } from "./state";

const { wikiLinks, wikiPages } = schema;

export interface PageGiven {
  title: string;
  /** Markdown. */
  text: string;
  folder?: string;
  tags?: string[];
}

const tellOf = async ({ db, pubsub }: Pick<AppPlacesDeps, "db" | "pubsub">, page: PageRow, what: Told) =>
  announce({ db, pubsub }, page.orgId, await summaryOf(db, page), what);
type Told = "created" | "updated" | "deleted";

/** The answer as JSON. */
export async function makePage(
  deps: AppPlacesDeps,
  app: AppRef,
  given: PageGiven & { sharedWith?: string[] },
  how: Making,
): Promise<string> {
  // The folder comes apart, so a "/" in the title is one of the title's.
  const title = cleanTitle(keepSlashes(given.title));
  const wanted = wikiSlug(title);
  if (!wanted) throw new NotTaken("a page's title needs letters or numbers");
  const [body, folder] = [cleanBody(given.text), cleanFolder(given.folder)];
  const written = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "pages", how, { isNew: true });
    if ("before" in begun) return begun;
    const { orgId } = app;
    const now = await audienceNow(tx, app);
    const people = chosenPeople(now, given.sharedWith);
    const sharedAs = sharingOf(now, people);
    const [page] = await tx
      .insert(wikiPages)
      .values({
        ...{ orgId, title, body, folder, tags: cleanTags(given.tags) ?? [] },
        // Never another page's address, nor a word that there is one.
        slug: await freeSlug(tx, orgId, wanted),
        ...(await placement(tx, orgId, folder, { ...OPEN, ...readersAs(sharedAs), createdByType: "app" })),
        ...{ createdByType: "app", createdById: app.id, updatedByType: "app", updatedById: app.id },
      })
      .returning();
    if (!page) throw new Error("wiki insert returned nothing");
    const { id } = page;
    await addVersion(tx, page, { type: "app", id: app.id }, "created the page");
    await syncWikiLinks(tx, orgId, { type: "page", id }, body);
    await claimLinks(tx, page);
    await enqueueIndex(tx, { orgId, kind: "wiki", sourceId: id });
    const row = { id, pageId: id, orgId, appId: app.id, appName: begun.its.name };
    await tx.insert(made).values({ ...row, people, sharedAs, settledAs: now.digest, createdAt: how.now() });
    await auditMade(tx, begun.its, "made", { what: "pages", id, by: how.by });
    const answer = JSON.stringify({ id });
    if (how.once) await keepReceipt(tx, orgId, how.once, answer);
    return { answer, page };
  });
  if ("before" in written) return written.before;
  await tellOf(deps, written.page, "created");
  return written.answer;
}

/** The page, held. Null: it is in the trash. */
async function ownPage(tx: Transaction, app: AppRef, id: string): Promise<PageRow | null> {
  await ownMade(tx, app, "pages", id);
  const [page] = await tx
    .select()
    .from(wikiPages)
    .where(and(eq(wikiPages.id, id), eq(wikiPages.orgId, app.orgId), isNull(wikiPages.deletedAt)))
    .for("no key update");
  if (page?.locked) throw new NotTaken("a person locked that page");
  return page ?? null;
}
const isOwn = (app: AppRef, id: string) =>
  and(eq(wikiPages.id, id), isNull(wikiPages.deletedAt), madeBySql(sql`${wikiPages.id}`, app.id));

/** What is left out stays. The page keeps its address, and the folder a person may have moved it to. */
export async function updatePage(
  deps: AppPlacesDeps,
  app: AppRef,
  id: string,
  given: Partial<Pick<PageGiven, "title" | "text" | "tags">>,
  how: Making,
): Promise<void> {
  const changed = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "pages", how, { isNew: false });
    if ("before" in begun) return null;
    const page = await ownPage(tx, app, id);
    if (!page) throw new NoSuchMade("pages", id);
    const next = {
      title: given.title === undefined ? page.title : cleanTitle(keepSlashes(given.title)),
      body: given.text === undefined ? page.body : cleanBody(given.text),
      tags: cleanTags(given.tags) ?? page.tags,
    };
    const isSame =
      next.title === page.title && next.body === page.body && next.tags.join("\n") === page.tags.join("\n");
    if (how.once) await keepReceipt(tx, app.orgId, how.once, "null");
    if (isSame) return null;
    const by = { updatedByType: "app", updatedById: app.id, updatedAt: new Date() };
    const [row] = await tx
      .update(wikiPages)
      .set({ ...next, ...by, version: sql`${wikiPages.version} + 1` })
      .where(isOwn(app, id))
      .returning();
    if (!row) throw new NoSuchMade("pages", id);
    await addVersion(tx, row, { type: "app", id: app.id }, "edited");
    await syncWikiLinks(tx, app.orgId, { type: "page", id }, next.body);
    await enqueueIndex(tx, { orgId: app.orgId, kind: "wiki", sourceId: id });
    await auditMade(tx, begun.its, "made_changed", { what: "pages", id, by: how.by });
    return row;
  });
  if (changed) await tellOf(deps, changed, "updated");
}

/** To the trash, where people may bring it back from. */
export async function deletePage(deps: AppPlacesDeps, app: AppRef, id: string, how: Making): Promise<void> {
  const deleted = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "pages", how, { isNew: false });
    if ("before" in begun) return null;
    const page = await ownPage(tx, app, id);
    if (how.once) await keepReceipt(tx, app.orgId, how.once, "null");
    if (!page) return null;
    const [row] = await tx
      .update(wikiPages)
      .set({ deletedAt: new Date(), updatedAt: new Date(), agentContext: false })
      .where(isOwn(app, id))
      .returning();
    if (!row) return null;
    await tx.update(wikiLinks).set({ toPageId: null }).where(eq(wikiLinks.toPageId, id));
    await enqueueIndex(tx, { orgId: app.orgId, kind: "wiki", sourceId: id });
    await auditMade(tx, begun.its, "made_deleted", { what: "pages", id, by: how.by });
    return row;
  });
  if (deleted) await tellOf(deps, deleted, "deleted");
}
