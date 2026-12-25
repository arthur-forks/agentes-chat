/**
 * What a Visit moves between its computer and the app's files (ADR 0411 §11): each a part at a time, straight between that
 * computer and the store. The computer names no file and no path of the app's: it sends the parts of a file that the
 * server waits for, and fetches once the one it was offered.
 */
import {
  APP_FILE_BYTES,
  APP_VISIT_MS,
  type VisitFile,
  type VisitFileCommand,
  type VisitFileTo,
} from "@agenteschat/adapters";
import { and, eq, isNull, schema, sql } from "@agenteschat/db";
import { NotFoundError } from "../../errors";
import { offerPull } from "../../file-pulls";
import { drop, joinParts, pathIn, reservedOf, startParts, takePart, whatCame } from "../app-files/in-parts";
import { plainName } from "../app-files/names";
import { nameOf } from "../app-files/path";
import { type AppFileDeps, fileOrNone, mostIn, oneFileIsAtMost, putInPlace } from "../app-files/records";
import type { AppRef, StepWrite } from "../database";
import { refusal } from "../database/answers";
import type { VisitRow } from "./state";

const { workspaceAppStoredFiles: files, workspaceAppVisits: visits } = schema;

/** What has its computer make a file, but for how large it may be. */
export type VisitMake = VisitFileCommand extends infer C
  ? C extends VisitFileCommand
    ? Omit<C, "most">
    : never
  : never;

const TYPES: Record<VisitFileCommand["verb"], string> = {
  screenshot: "image/png",
  pdf: "application/pdf",
  download: "",
};

/** The most a file may be where this app's go: its computer is told before the file is made. */
export const mostFor = async ({ blobs }: AppFileDeps, { orgId }: AppRef) => mostIn((await blobs.forOrg(orgId)).store);

/**
 * Makes one that waits on the Visit's computer the app's, and answers it as JSON. `path`: null for one of its own, which no
 * file is at. `sends`: has the computer send it, or say that it hasn't it any more.
 */
export async function takeFile(
  deps: AppFileDeps,
  app: AppRef,
  { id: visit, executionId }: Pick<VisitRow, "id" | "executionId">,
  { made, verb, path, once }: { made: VisitFile; verb: VisitFileCommand["verb"]; path: string | null; once: StepWrite },
  sends: (to: VisitFileTo) => Promise<boolean>,
): Promise<string> {
  const at = path ?? pathIn(`visits/${executionId}/`, made.name);
  const most = await mostFor(deps, app);
  const row = await startParts(deps, app, { path: at, size: made.size, type: TYPES[verb], most, visit });
  let isKept = false;
  try {
    if (made.size > 0 && !(await sends({ id: row.id, partSize: row.partSize })))
      throw refusal("unreachable", { reason: "computer" });
    const written = await joinParts(deps, app, row);
    const kept = await putInPlace(deps, app, reservedOf(row), written, { once, isFresh: path === null });
    isKept = !("before" in kept);
    return "before" in kept ? kept.before : JSON.stringify(kept);
  } finally {
    if (!isKept) await drop(deps, app, row, await whatCame(deps, app, row));
  }
}

/** A part of a file that this computer was asked for, by a Visit that is open on it. Nothing else of any app's takes one. */
export async function takeVisitPart(
  deps: AppFileDeps,
  { machineId, id, number }: { machineId: string; id: string; number: number },
  read: (bytes: number) => Promise<Uint8Array>,
): Promise<void> {
  const [found] = await deps.db
    .select({ file: files })
    .from(files)
    .innerJoin(visits, eq(visits.id, files.visitId))
    .where(
      and(eq(files.id, id), sql`${files.state} = 'writing'`, eq(visits.machineId, machineId), isNull(visits.endedAt)),
    );
  if (!found?.file.appId) throw new NotFoundError("This file isn't waited for", "upload.not_found");
  await takePart(deps, { id: found.file.appId, orgId: found.file.orgId }, found.file, number, read);
}

/** One of the app's files, as its Visit's computer may fetch it once, for as long as `use` takes. */
export async function lendFile<T>(
  deps: AppFileDeps,
  app: AppRef,
  { machineId, path }: { machineId: string; path: string },
  use: (file: { pull: string; name: string; size: number; sha256: string }) => Promise<T>,
): Promise<T> {
  const file = await fileOrNone(deps.db, app, path);
  const { size, sha256 } = file;
  // `ctx.files.pack` makes larger ones.
  if (size > APP_FILE_BYTES) throw oneFileIsAtMost(APP_FILE_BYTES);
  // Whatever the Visit does before it may take as long as the Visit has.
  const to = { orgId: app.orgId, machineId, lastsMs: APP_VISIT_MS };
  return offerPull(deps, to, file, (pull) => use({ pull, name: plainName(nameOf(path)), size, sha256 }));
}
