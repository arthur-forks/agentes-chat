/**
 * How a place of the workspace is given to an app and taken back (ADR 0409 §6, ADR 0401 §5): whoever manages the
 * workspace's apps binds a Need to a channel, a folder or the wiki. A private channel takes a member of it, each time: as it
 * is given, as the app is opened to more people, and as it lets the app read again after it turned private.
 */
import { APP_PLACES } from "@agenteschat/adapters";
import { and, type Executor, eq, inArray, schema, sql } from "@agenteschat/db";
import { UUID } from "../../authority";
import { ForbiddenError, NotFoundError, ValidationError } from "../../errors";
import type { AppRef } from "../database";
import { dropUnheard, losePlaces } from "../messages/state";
import type { PlaceToApprove } from "./approved";

const { channelMembers, channels, driveFolders, workspaceAppBoundPlaces: places, workspaceAppTouched } = schema;

export type BoundPlaceRow = typeof places.$inferSelect;

/** What a person chose for a Need as they approved it. */
export interface PlaceChoice {
  /** The id of a channel. */
  channel?: string;
  /** The id of a folder of the Drive, or the files shared with everyone, wherever they are. */
  folder?: string | "everyone";
  /** Of a channel, what was said before too. Left out: from now on. */
  history?: boolean;
}

const isMember = async (db: Executor, channelId: string, userId: string) => {
  const [found] = await db
    .select({ id: channelMembers.id })
    .from(channelMembers)
    .where(and(eq(channelMembers.channelId, channelId), eq(channelMembers.userId, userId)));
  return found !== undefined;
};
const notInChannel = () =>
  new ForbiddenError(
    "A private channel is given to an app only by a member of it who manages Workspace apps",
    "workspace_app.not_in_channel",
  );
const noPlace = () =>
  new ValidationError("Choose the place the app reads: a channel, or a folder", "workspace_app.no_such_place");

/** A channel an app may be given, its row held: what it is can't change before the piece is kept. */
async function channelToGive(tx: Executor, orgId: string, channelId: string, by: string) {
  const [channel] = await tx
    .select()
    .from(channels)
    .where(and(eq(channels.id, channelId), eq(channels.orgId, orgId)))
    .for("share");
  const isOne =
    channel?.kind === "channel" && channel.dmKey === null && channel.archivedAt === null && channel.deletedAt === null;
  if (!isOne) throw noPlace();
  if (channel.visibility === "private" && !(await isMember(tx, channelId, by))) throw notInChannel();
  return channel;
}

/** Binds a Need, in a transaction that holds the app's row. What it was bound to before ends. What it is bound to now. */
export async function bindPlace(
  tx: Executor,
  app: AppRef,
  piece: PlaceToApprove,
  choice: PlaceChoice | undefined,
  { by, knowsPrivate }: { by: string; knowsPrivate: boolean },
): Promise<{ name: string | null; channelId?: string; history: boolean }> {
  const its = and(eq(places.appId, app.id), eq(places.need, piece.need));
  const others = await tx.$count(places, and(eq(places.appId, app.id), sql`${places.need} <> ${piece.need}`));
  if (others >= APP_PLACES)
    throw new ValidationError(`An app reads at most ${APP_PLACES} places`, "workspace_app.places_full", {
      max: APP_PLACES,
    });
  const values = { orgId: app.orgId, appId: app.id, need: piece.need, kind: piece.is, approvedByUserId: by };
  let more: Partial<typeof places.$inferInsert> = {};
  let name: string | null = null;
  let channelId: string | undefined;
  if (piece.is === "channel") {
    if (!choice?.channel || !UUID.test(choice.channel)) throw noPlace();
    // It never gets more than its source asks for.
    if (choice.history && !piece.history)
      throw new ValidationError("The app doesn't ask for the channel's history", "workspace_app.no_such_piece");
    const channel = await channelToGive(tx, app.orgId, choice.channel, by);
    // It may have turned private since they picked it, and nothing told them who may come to see it.
    if (channel.visibility === "private" && !knowsPrivate)
      throw new ForbiddenError(
        "The channel is private, and everyone who uses the app may come to see what it shows from there: say that you know",
        "workspace_app.private_channel",
      );
    name = channel.name;
    channelId = channel.id;
    const [has] = await tx.select().from(places).where(its);
    // The same channel goes on as it is where nothing but posting is new: what it reads there, and its copy of it.
    const same = has?.channelId === channel.id && has.stopped === null ? has : undefined;
    if (same && piece.adds?.every((what) => what === "post")) {
      const approved = { postsFrom: new Date(), approvedByUserId: by, approvedAt: new Date() };
      await tx.update(places).set(approved).where(eq(places.id, same.id));
      return { name, channelId, history: same.withHistory };
    }
    more = {
      channelId: channel.id,
      asPrivate: channel.visibility === "private",
      withHistory: choice.history === true,
      askedHistory: piece.history === true,
      ...(piece.reads === false ? { readsFrom: sql`'infinity'` as unknown as Date } : {}),
      ...(piece.posts ? { postsFrom: same?.postsFrom ?? new Date() } : {}),
    };
  }
  if (piece.is === "folder") {
    if (!choice?.folder) throw noPlace();
    if (choice.folder === "everyone") more = { everywhere: true };
    else {
      const [folder] = UUID.test(choice.folder)
        ? await tx
            .select({ id: driveFolders.id, name: driveFolders.name })
            .from(driveFolders)
            .where(and(eq(driveFolders.id, choice.folder), eq(driveFolders.orgId, app.orgId)))
            .for("share")
        : [];
      if (!folder) throw noPlace();
      name = folder.name;
      more = { folderId: folder.id };
    }
  }
  const [had] = await tx.delete(places).where(its).returning();
  await tx.insert(places).values({ ...values, ...more });
  if (had) {
    // What it copied from another one before is of no place it has any more.
    const isSame =
      had.kind === piece.is &&
      had.channelId === (more.channelId ?? null) &&
      had.folderId === (more.folderId ?? null) &&
      had.everywhere === (more.everywhere ?? false);
    await (isSame ? dropUnheard(tx, app) : losePlaces(tx, app, [piece.need]));
  }
  return { name, channelId, history: more.withHistory === true };
}

/** Takes these places back, whatever Version runs, and answers with them. */
export async function takePlacesBack(tx: Executor, app: AppRef, needs: readonly string[]): Promise<BoundPlaceRow[]> {
  if (needs.length === 0) return [];
  const its = and(eq(places.appId, app.id), inArray(places.need, [...needs]));
  const gone = await tx.delete(places).where(its).returning();
  if (gone.length > 0)
    await losePlaces(
      tx,
      app,
      gone.map(({ need }) => need),
    );
  return gone;
}

/**
 * Lets an app read a channel again that turned private (ADR 0409 §6), as it was given: with the history it had, or from the
 * moment it was given on. What was said while it was stopped is among it, as the dialog says, and the app starts its copy
 * over.
 */
export async function letReadAgain(tx: Executor, app: AppRef, need: string, by: string): Promise<BoundPlaceRow> {
  const its = and(eq(places.appId, app.id), eq(places.need, need));
  const [has] = await tx.select().from(places).where(its);
  if (!has?.channelId || has.stopped !== "private")
    throw new NotFoundError("The app has no such place that stopped", "workspace_app.no_such_place");
  const channel = await channelToGive(tx, app.orgId, has.channelId, by);
  // As a new place is: the app starts its copy of it over. In place, for no `Date` holds the moment it reads from.
  await tx.delete(workspaceAppTouched).where(eq(workspaceAppTouched.placeId, has.id));
  const [made] = await tx
    .update(places)
    .set({
      id: Bun.randomUUIDv7(),
      settledXact: null,
      stopped: null,
      asPrivate: channel.visibility === "private",
      approvedByUserId: by,
      approvedAt: new Date(),
    })
    .where(its)
    .returning();
  return made as BoundPlaceRow;
}
