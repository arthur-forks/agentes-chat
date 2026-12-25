/**
 * A file an app puts in the Drive (ADR 0409 §9, ADR 0415 §8): a copy of one it keeps, made from store to store, so its
 * bytes go through no code. A file of the workspace from then on, and counted as one.
 */
import { and, eq, isNull, schema, sql, type Transaction } from "@agenteschat/db";
import { cleanFileName, type FileSharing, insertAppFile, insertVersionRows, trashFilesOfApp } from "../../artifacts";
import { publishListChanged } from "../../events";
import { NotTaken } from "../app-files/path";
import { filesAt, givenUp } from "../app-files/records";
import type { AppRef } from "../database";
import { keepReceipt } from "../executions/state";
import type { AppPlacesDeps } from "../places/ask";
import { keepCopies, withCopies } from "../posts/copies";
import { audienceNow, chosenPeople, type Sharing, sharingOf } from "./audience";
import { madeBySql } from "./author";
import { auditMade, beginMaking, isSealedTalk, type Making, made, NoSuchMade, ownMade, weighMaking } from "./state";

const { artifacts, workspaceAppSealedFiles: sealed } = schema;

export interface FileGiven {
  /** A path of the app's own files. */
  file: string;
  /** What it is called in the Drive. Left out, as it is there; of one that is in the Drive already, as it is called. */
  name?: string;
}
type ArtifactRow = typeof artifacts.$inferSelect;

export const fileSharing = ({ everyone, userIds, roleIds }: Sharing): FileSharing =>
  everyone ? { mode: "everyone", userIds: [], roleIds: [] } : { mode: "people", userIds, roleIds };
/** A file that only its maker and administrators see is shared with nobody. */
export const sharingOfFile = (file: Pick<ArtifactRow, "share" | "shareUserIds" | "shareRoleIds">): Sharing => ({
  everyone: file.share === "everyone",
  userIds: file.share === "people" ? file.shareUserIds : [],
  roleIds: file.share === "people" ? file.shareRoleIds : [],
});

/** Puts it in the Drive. The answer as JSON. */
export async function makeFile(
  deps: AppPlacesDeps,
  app: AppRef,
  given: FileGiven & { sharedWith?: string[] },
  how: Making,
): Promise<string> {
  // Before any byte is copied: what would be refused anyway, and which file it is.
  const asked = await deps.db.transaction(async (tx) => {
    const held = await weighMaking(tx, app, "files", how, { isNew: true });
    if ("before" in held) return held;
    chosenPeople(await audienceNow(tx, app), given.sharedWith);
    return { files: await filesAt(tx, app, [given.file]) };
  });
  if ("before" in asked) return asked.before;
  const into = { channelId: null, over: how.over };
  const written = await withCopies(deps, app, asked.files, into, (copies) =>
    deps.db.transaction(async (tx) => {
      const begun = await beginMaking(tx, app, "files", how, { isNew: true });
      if ("before" in begun) return begun;
      const [copy] = copies;
      if (!copy) throw givenUp();
      const { its } = begun;
      const { orgId } = app;
      const now = await audienceNow(tx, app);
      const people = chosenPeople(now, given.sharedWith);
      const sharedAs = sharingOf(now, people);
      const author = { type: "app" as const, id: app.id, name: its.name };
      const name = given.name ? cleanFileName(given.name) : copy.name;
      const where = { channelId: null, threadId: null, sharing: fileSharing(sharedAs) };
      await insertAppFile(tx, { ...where, id: copy.id, orgId, app: author, name }, copy.blob);
      await keepCopies(tx, copies);
      const row = { id: copy.id, artifactId: copy.id, orgId, appId: app.id, appName: its.name };
      await tx.insert(made).values({ ...row, people, sharedAs, settledAs: now.digest, createdAt: how.now() });
      await auditMade(tx, its, "made", { what: "files", id: copy.id, by: how.by });
      const answer = JSON.stringify({ id: copy.id });
      if (how.once) await keepReceipt(tx, orgId, how.once, answer);
      return { answer };
    }),
  );
  if ("before" in written) return written.before;
  await tellOfFiles(deps, app.orgId);
  return written.answer;
}

/** The file, held. Null: it is in the trash. Of a confidential matter by now, it is not the app's to touch. */
async function ownFile(tx: Transaction, app: AppRef, id: string): Promise<ArtifactRow | null> {
  await ownMade(tx, app, "files", id);
  const [file] = await tx
    .select()
    .from(artifacts)
    .where(and(eq(artifacts.id, id), eq(artifacts.orgId, app.orgId), isNull(artifacts.deletedAt)))
    .for("no key update");
  if (!file) return null;
  const [closed] = await tx.select({ id: sealed.artifactId }).from(sealed).where(eq(sealed.artifactId, id));
  if (closed || (await isSealedTalk(tx, app.orgId, file.conversationChannelId)))
    throw new NotTaken("that file is closed to the app");
  return file;
}

/** Another version of a file the app made, from one it keeps. With the same bytes and no other name, nothing. */
export async function updateFile(
  deps: AppPlacesDeps,
  app: AppRef,
  id: string,
  given: FileGiven,
  how: Making,
): Promise<void> {
  const asked = await deps.db.transaction(async (tx) => {
    if ("before" in (await weighMaking(tx, app, "files", how, { isNew: false }))) return null;
    if (!(await ownFile(tx, app, id))) throw new NoSuchMade("files", id);
    return filesAt(tx, app, [given.file]);
  });
  if (!asked) return;
  const [source] = asked;
  const written = await withCopies(deps, app, asked, { channelId: null, into: id, over: how.over }, (copies) =>
    deps.db.transaction(async (tx) => {
      const begun = await beginMaking(tx, app, "files", how, { isNew: false });
      if ("before" in begun) return begun;
      const [copy] = copies;
      if (!copy || !source) throw givenUp();
      const { its } = begun;
      const file = await ownFile(tx, app, id);
      if (!file) throw new NoSuchMade("files", id);
      const [last] = await tx
        .select({ sha256: schema.artifactVersions.sha256, fileName: schema.artifactVersions.fileName })
        .from(schema.artifactVersions)
        .where(
          and(eq(schema.artifactVersions.artifactId, id), eq(schema.artifactVersions.version, file.currentVersion)),
        );
      const name = given.name && cleanFileName(given.name);
      const fileName = name || last?.fileName || copy.name;
      const isSame = last?.sha256 === source.sha256 && last.fileName === fileName;
      if (isSame) {
        if (how.once) await keepReceipt(tx, app.orgId, how.once, "null");
        return { before: "null" };
      }
      const author = { type: "app" as const, id: app.id };
      // A person may call it otherwise in the Drive: that stays too.
      const title = name || file.title;
      const next = { title, excerpt: fileName, fileName, note: null, blob: copy.blob, author, runId: null };
      const mine = madeBySql(sql`${artifacts.id}`, app.id);
      const changed = await insertVersionRows(tx, file, next, undefined, mine);
      if (!changed) throw givenUp();
      await keepCopies(tx, copies);
      await auditMade(tx, its, "made_changed", { what: "files", id, by: how.by });
      if (how.once) await keepReceipt(tx, app.orgId, how.once, "null");
      return { changed };
    }),
  );
  if ("changed" in written) await tellOfFiles(deps, app.orgId);
}

/** To the trash, where whoever looks after the app may restore it. What is there already stays. */
export async function deleteFile(deps: AppPlacesDeps, app: AppRef, id: string, how: Making): Promise<void> {
  const dropped = await deps.db.transaction(async (tx) => {
    const begun = await beginMaking(tx, app, "files", how, { isNew: false });
    if ("before" in begun) return false;
    const file = await ownFile(tx, app, id);
    if (file) {
      const which = and(eq(artifacts.id, id), madeBySql(sql`${artifacts.id}`, app.id));
      await trashFilesOfApp(tx, { orgId: app.orgId, appId: app.id, which });
      await auditMade(tx, begun.its, "made_deleted", { what: "files", id, by: how.by });
    }
    if (how.once) await keepReceipt(tx, app.orgId, how.once, "null");
    return file !== null;
  });
  if (dropped) await tellOfFiles(deps, app.orgId);
}

export const tellOfFiles = ({ pubsub }: Pick<AppPlacesDeps, "pubsub">, orgId: string) =>
  publishListChanged(pubsub, orgId, "artifacts");
