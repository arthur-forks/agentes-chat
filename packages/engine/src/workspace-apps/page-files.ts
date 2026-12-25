/**
 * The files of an app's page (ADR 0415 §5, §6): what its host asks for the person who looks, with the reference that the
 * app's code handed them. Each time, whether they may use the app now, how it stands, and whether the file is still the one
 * they were shown are looked at anew. And what they add with a File picker, into the folder the code named.
 */
import {
  APP_FILE_WHOLE_BYTES,
  APP_PAGE_FILE_READS_A_MINUTE,
  APP_PAGE_PICTURES_A_MINUTE,
  APP_PAGE_SOUNDS_A_MINUTE,
  APP_PICKS_A_MINUTE,
  APP_SOUND_READ_BYTES,
  AppRefusal,
  retryInSeconds,
} from "@agenteschat/adapters";
import { fileForApp } from "../artifacts";
import { ConflictError, NotFoundError, TooManyError, UnavailableError, ValidationError } from "../errors";
import type { FileUploadView } from "../file-uploads";
import { soundLengthMs } from "../sound-length";
import { type ThumbWidth, thumbnail } from "../thumbnail";
import { bytesOf, readWhole, streamOf, withPlace } from "./app-files/bytes";
import { nameOf } from "./app-files/path";
import { cancelPicked, finishPicked, pickedSoFar, signPicked, startPicked, takePicked } from "./app-files/picked";
import { type AppFileValue, fileNow, keepLength } from "./app-files/records";
import type { RefOf } from "./app-files/refs";
import { type AppPageAsking, type AppPageDeps, appClosedTo, openAppTo } from "./page";
import { declaredPlaces } from "./places/approved";
import { readsItem } from "./places/read";
import { placeFor } from "./places/readable";
import { viewOf } from "./places/view";
import { type AppStanding, appHeld, isAppHeld } from "./standing";
import { piecesWhile } from "./while-allowed";

/** Nobody opens or adds a file there: the page itself isn't drawn either. */
function isDrawn(standing: AppStanding) {
  if (standing.state === "archived") throw new ConflictError("This app is archived", "workspace_app.archived");
  if (isAppHeld(standing)) throw appHeld();
}
const gone = () => new NotFoundError("This file isn't here any more", "workspace_app.file_gone");

/** Counts one of the person's in the app, and refuses the one too many. */
async function counted(
  { rateLimiter }: AppPageDeps,
  { appId, userId }: { appId: string; userId: string },
  [what, limit]: [string, number],
) {
  const { allowed, resetAt } = await rateLimiter.consume(`${what}:${appId}:${userId}`, { limit, windowMs: 60_000 });
  if (!allowed) throw new TooManyError("Too many files at once", "rate_limited", { seconds: retryInSeconds(resetAt) });
}

/** The app as it stands for the person, with what their reference is of. */
async function opened(deps: AppPageDeps, asking: AppPageAsking, ref: string, rate: [string, number]) {
  const { app, version, standing, viewer } = await openAppTo(deps.db, asking);
  await counted(deps, { appId: app.id, userId: viewer.id }, rate);
  isDrawn(standing);
  const found = deps.fileRefs?.open({ orgId: app.orgId, appId: app.id, userId: viewer.id }, ref);
  if (!found) throw gone();
  if (found.isOver)
    throw new ConflictError("What the page was shown is too old to open", "workspace_app.file_ref_over");
  return { app, version, isPaused: standing.state === "paused", viewer, of: found.of };
}
const paused = () => new ConflictError("This app is paused", "workspace_app.paused");

type Opened = Awaited<ReturnType<typeof opened>>;
type Its = { name: string; type: string; size: number } & (
  | {
      stored: Parameters<typeof bytesOf>[1];
      /** What was read of how long one of the app's own plays: 0 where its bytes don't say. */
      durationMs?: number | null;
    }
  | { body: Uint8Array }
);

/** The file, if it is still the one that was shown. */
async function fileOf(deps: AppPageDeps, its: Opened, of: RefOf): Promise<Its> {
  const { app, isPaused } = its;
  if ("own" in of) {
    const row = await fileNow(deps.db, app, of.own);
    if (!row) throw gone();
    return { name: nameOf(row.path), type: row.contentType, size: row.size, stored: row, durationMs: row.durationMs };
  }
  if ("folder" in of) throw gone();
  // A Paused app keeps what is its own in sight, and reads nothing of the workspace.
  if (isPaused) throw paused();
  if (!(await readsPlace(deps, its, of))) throw gone();
  const file = deps.places ? await fileForApp(deps.places, app.orgId, of.file) : null;
  if (!file) throw gone();
  return { ...file, size: "stored" in file ? file.stored.size : file.body.byteLength };
}
async function readsPlace(
  { db }: AppPageDeps,
  { app, version, viewer }: Pick<Opened, "app" | "version" | "viewer">,
  of: Exclude<RefOf, { own: string } | { folder: string }>,
): Promise<boolean> {
  const { file } = of;
  if ("as" in of) {
    // As the page's code would read it for whoever looks now: in their own name alone.
    const view = version?.declaration.lentView && (await viewOf(db, app, { via: "page", person: viewer }, of.as));
    return !!view && readsItem(db, app, { kind: "view", view, channelId: null }, "file", file);
  }
  const { need } = of;
  const declared = version && declaredPlaces(version.declaration).find((one) => one.need === need);
  if (!declared) return false;
  try {
    return await readsItem(db, app, await placeFor(db, app, declared), "file", file);
  } catch (error) {
    if (error instanceof AppRefusal) return false;
    throw error;
  }
}

/** A file for the person's viewer, or to download. Its bytes come for as long as they may have them (ADR 0401 §3). */
export async function openPageFile(deps: AppPageDeps, asking: AppPageAsking, ref: string) {
  const its = await opened(deps, asking, ref, ["app-page-file", APP_PAGE_FILE_READS_A_MINUTE]);
  const file = await fileOf(deps, its, its.of);
  const { of } = its;
  const refused = async () => {
    const closed = await appClosedTo(deps.db, asking);
    if (closed) return closed;
    const { app, version, viewer, standing } = await openAppTo(deps.db, asking);
    if (isAppHeld(standing)) return appHeld();
    if ("own" in of || "folder" in of) return null;
    return standing.state === "live" && (await readsPlace(deps, { app, version, viewer }, of)) ? null : gone();
  };
  const { name, type, size } = file;
  return {
    ...{ name, type, size },
    /** From `start` to before `end`. What the store lost is refused before anything of it is answered. */
    read: (start: number, end: number): Promise<ReadableStream<Uint8Array>> => {
      const pieces = "stored" in file ? bytesOf(deps, file.stored, { start, end }) : [file.body.subarray(start, end)];
      return streamOf(piecesWhile(refused, pieces)).catch(asPerson);
    },
  };
}

/** A picture made small, for the page itself to draw. Null: it is none that can be. */
export async function pagePicture(
  deps: AppPageDeps,
  asking: AppPageAsking,
  ref: string,
  width: ThumbWidth,
): Promise<Uint8Array | null> {
  const its = await opened(deps, asking, ref, ["app-page-picture", APP_PAGE_PICTURES_A_MINUTE]);
  const file = await fileOf(deps, its, its.of);
  if (!("stored" in file) || file.size === 0 || file.size > APP_FILE_WHOLE_BYTES || !file.type.startsWith("image/"))
    return null;
  const { orgId, storageConfigId, blobKey, size } = file.stored;
  const store = await deps.blobs.forConfig(orgId, storageConfigId);
  return thumbnail(`${storageConfigId ?? "platform"}/${blobKey}`, width, () => readWhole(store, blobKey, 0, size - 1));
}

/**
 * How long a sound plays, in milliseconds, by its own bytes: not every browser can read it from the file. Null: they
 * don't say, or it is no sound.
 */
export async function pageSoundLength(deps: AppPageDeps, asking: AppPageAsking, ref: string): Promise<number | null> {
  const its = await opened(deps, asking, ref, ["app-page-sound", APP_PAGE_SOUNDS_A_MINUTE]);
  const file = await fileOf(deps, its, its.of);
  if (!("stored" in file) || !file.type.startsWith("audio/")) return null;
  const { stored, size, durationMs = null } = file;
  if (durationMs !== null) return durationMs || null;
  if (size === 0 || size > APP_SOUND_READ_BYTES) return null;
  const store = await deps.blobs.forConfig(stored.orgId, stored.storageConfigId);
  const read = await withPlace(its.app.id, async () =>
    soundLengthMs(await readWhole(store, stored.blobKey, 0, size - 1).catch(asPerson)),
  );
  if ("own" in its.of) await keepLength(deps.db, its.of.own, read);
  return read;
}

/** What an app's code is refused, in words for a person who sends a file. */
function asPerson(error: unknown): never {
  if (!(error instanceof AppRefusal)) throw error;
  const { code, seconds, reason } = error.failure;
  // Some were said in a person's words before they were in the code's.
  if (error.cause instanceof ConflictError || error.cause instanceof ValidationError) throw error.cause;
  if (code === "store_full") throw new ConflictError("This app keeps as many files as it can", "workspace_app.full");
  if (code === "rate_limited")
    throw new TooManyError("This app took all it can for today", "workspace_app.files_a_day", {
      seconds: seconds ?? null,
    });
  throw new UnavailableError("The files can't be reached now", "workspace_app.files_away", { reason: reason ?? null });
}

/** Where a person may add files now: an app that acts, and that they may use. */
async function taking(deps: AppPageDeps, asking: AppPageAsking) {
  const { app, standing, viewer } = await openAppTo(deps.db, asking);
  isDrawn(standing);
  if (standing.state === "paused") throw paused();
  return { app, userId: viewer.id };
}

/** Begins to take a file from the person, into the folder that `to` stands for. */
export async function startPageUpload(
  deps: AppPageDeps,
  asking: AppPageAsking,
  { to, ...file }: { to: string; name: string; size: number; type?: string },
): Promise<FileUploadView> {
  const { app, userId } = await taking(deps, asking);
  await counted(deps, { appId: app.id, userId }, ["app-page-pick", APP_PICKS_A_MINUTE]);
  const found = deps.fileRefs?.open({ orgId: app.orgId, appId: app.id, userId }, to);
  if (!found || !("folder" in found.of))
    throw new NotFoundError("This page has nowhere to put a file", "workspace_app.no_folder");
  if (found.isOver) throw new ConflictError("This page was opened too long ago", "workspace_app.file_ref_over");
  return startPicked(deps, app, { userId, folder: found.of.folder, ...file }).catch(asPerson);
}

/** What goes on with an upload of the person's own. Each looks again at whether the app takes files from them. */
export const pageUpload = (deps: AppPageDeps, asking: AppPageAsking, id: string) => ({
  soFar: async (): Promise<FileUploadView> => {
    const { app, userId } = await taking(deps, asking);
    return pickedSoFar(deps, app, userId, id);
  },
  links: async (numbers: number[]) => {
    const { app, userId } = await taking(deps, asking);
    return signPicked(deps, app, userId, id, numbers).catch(asPerson);
  },
  take: async (number: number, read: (bytes: number) => Promise<Uint8Array>): Promise<void> => {
    const { app, userId } = await taking(deps, asking);
    await takePicked(deps, app, userId, { id, number, read }).catch(asPerson);
  },
  finish: async (): Promise<Omit<AppFileValue, "sha256">> => {
    const { app, userId } = await taking(deps, asking);
    const { sha256: _, ...file } = await finishPicked(deps, app, userId, id).catch(asPerson);
    return file;
  },
  /** Also from an app that was paused meanwhile: nothing of it is kept. */
  cancel: async (): Promise<void> => {
    const { app, viewer } = await openAppTo(deps.db, asking);
    await cancelPicked(deps, app, viewer.id, id);
  },
});
