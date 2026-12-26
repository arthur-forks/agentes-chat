/**
 * A Workspace app's source as files on the computer of the agent that builds it (ADR 0412 §2): what `fetch_app` lays down
 * there and what `submit_app` takes back. The runner keeps the folder (`apps/server/runner/app-folder.ts`); what stands in
 * it is as hostile as any source, so it passes the checks of every submit. No file of somebody's is ever written over: each
 * write says which file it takes the place of, and one that isn't that any more stays.
 */
import { createHash } from "node:crypto";
import {
  APP_FOLDER_LIMITS,
  type AppBuildProblem,
  type AppFolderFile,
  type AppFolderOther,
  type AppFolderReply,
  type AppFolderRequest,
} from "@agenteschat/adapters";
import { type AppSourceFile, sizeProblems } from "@agenteschat/adapters/app-sandbox/build/source";
import { beside, EDITED, REFERENCE } from "@agenteschat/adapters/app-sandbox/editor";
import { z } from "zod";
import { getAgentCached } from "../agents";
import { ConflictError, ForbiddenError, NotFoundError, UnavailableError, ValidationError } from "../errors";
import { type MachineCaller, MachineRequestError } from "../machine-hub";
import { MachineOfflineError, MachinePausedError } from "../machines";
import { turnLock } from "../right-hand";
import { getSandboxSettings, SandboxUnavailableError, withConnectedMachine } from "../sandbox";
import type { ToolContext } from "../tools/types";
import { appVersion, type WorkspaceApp } from "./apps";
import { type AppVersion, type AppVersionDeps, appVersionFiles, changeOf, sourceHashes, staleBase } from "./versions";

type ReadDeps = Pick<AppVersionDeps, "db" | "blobs">;
type Ask = (request: AppFolderRequest) => Promise<AppFolderReply>;

const SOURCE = `${EDITED}/`;
/** Whose folder it is, what it was made from, and what we wrote beside the source, to tell what was changed since. */
const MARKER = `${REFERENCE}/app.json`;
const markerShape = z.object({
  app: z.string(),
  handle: z.string(),
  version: z.number().int().positive().nullable(),
  reference: z.record(z.string(), z.string()),
  /** The Version whose source is being put in: until that is done, the folder has some of each. */
  towards: z.number().int().positive().nullable().optional(),
});
/** The most names one line of an answer has. */
const NAMED = 20;

const digest = (data: Uint8Array | string) => createHash("sha256").update(data).digest("hex");
const names = (all: readonly string[]) =>
  all
    .slice(0, NAMED)
    .map((one) => JSON.stringify(one))
    .join(", ") + (all.length > NAMED ? ` and ${all.length - NAMED} more` : "");

/** The last of the app's id, for its start is the minute it was made in: apps made together share it. */
const folderName = ({ id, handle }: WorkspaceApp) => `${handle}-${id.replaceAll("-", "").slice(-8)}`;

/** The computer the agent's own file tools work on in this turn, asked for one app's folder. */
export async function appFolder(
  hub: MachineCaller,
  ctx: ToolContext,
  app: WorkspaceApp,
  signal = ctx.signal,
): Promise<Ask> {
  const machineId = ctx.bridge?.machineId;
  if (!machineId) throw new UnavailableError("There is no computer here to have the files on", NO_COMPUTER);
  const agent = await getAgentCached(ctx.db, ctx.orgId, ctx.agentId);
  const turn = { orgId: ctx.orgId, runId: ctx.runId, machineId, computer: true };
  if ((await turnLock(ctx.db, agent, turn)) === "chat")
    throw new ForbiddenError(
      "You have no file tools of your own in this turn, so a folder is no use to you: read the app with read_app and change it with change_app.",
      "workspace_app.no_file_tools",
    );
  if (!(await getSandboxSettings(ctx.db, ctx.orgId)).enabled)
    throw new UnavailableError("The agents' computers are turned off for this organization.", NO_COMPUTER);
  const computer = await withConnectedMachine(hub, ctx, { machineId }, async (one) => one).catch(inWords);
  return (request) => computer.provider.appFolder(computer.id, folderName(app), request, signal).catch(inWords);
}
const NO_COMPUTER = "workspace_app.no_computer";
/** What the computer says is wrong is the agent's to read; any other fault is ours. */
function inWords(error: unknown): never {
  const its = [MachineOfflineError, MachinePausedError, SandboxUnavailableError, MachineRequestError];
  if (!(error instanceof Error)) throw error;
  if (!its.some((kind) => error instanceof kind || error.cause instanceof kind)) throw error;
  throw new UnavailableError(error.message, NO_COMPUTER);
}

interface Made {
  version: AppVersion | null;
  reference: Record<string, string>;
  /** Another Version was coming in, and didn't come whole. */
  towards?: AppVersion | null;
}
/** The folder as it stands. */
interface Look {
  path: string;
  exists: boolean;
  full: boolean;
  files: Map<string, AppFolderFile>;
  others: AppFolderOther[];
  /** What the folder was made from. Null: nothing in it says so, or what does isn't this app's. */
  made: Made | null;
}
async function lookAt({ db }: ReadDeps, app: WorkspaceApp, ask: Ask): Promise<Look> {
  const { path, exists = false, files = [], others = [], full = false } = await ask({ action: "list" });
  const look = { path, exists, full, others, files: new Map(files.map((one) => [one.path, one])), made: null };
  if (!look.files.has(MARKER)) return look;
  const { read } = await ask({ action: "read", paths: [MARKER] });
  const marker = markerShape.safeParse(parsed(read?.[0]?.base64));
  if (!marker.success || marker.data.app !== app.id) return look;
  const { version, reference, towards } = marker.data;
  // A Version it names that the app doesn't have is no word of ours.
  const [from, to] = await Promise.all(
    [version, towards].map(async (number) => (number == null ? null : ((await appVersion(db, app, number)) ?? "none"))),
  );
  if (from === "none" || to === "none") return look;
  return {
    ...look,
    made: { version: from ?? null, reference, ...(towards === undefined ? {} : { towards: to ?? null }) },
  };
}
function parsed(base64 = ""): unknown {
  try {
    return JSON.parse(Buffer.from(base64, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

type Hashes = ReadonlyMap<string, string>;
const hashesOf = async ({ db }: ReadDeps, version: AppVersion | null): Promise<Hashes> =>
  new Map(version ? (await sourceHashes(db, version.id)).map(({ path, sha256 }) => [path, sha256]) : []);

const sourceOf = ({ files }: Look) =>
  [...files.values()]
    .filter(({ path }) => path.startsWith(SOURCE))
    .map((file) => ({ ...file, path: file.path.slice(SOURCE.length) }))
    .sort((a, b) => (a.path < b.path ? -1 : 1));
const oddInSource = ({ others }: Look) => others.filter(({ path }) => path === EDITED || path.startsWith(SOURCE));

/** What of the source is as none of these had it: somebody's own. */
function edited(look: Look, ...those: Hashes[]): string[] {
  const now = new Map(sourceOf(look).map(({ path, sha256 }) => [path, sha256 ?? "larger than any file of a source"]));
  const all = new Set([...now.keys(), ...(look.made ? those.flatMap((one) => [...one.keys()]) : [])]);
  const own = [...all].filter((path) => those.every((one) => now.get(path) !== one.get(path)));
  return [...own, ...oddInSource(look).map(({ path }) => path.slice(SOURCE.length))].sort();
}

/**
 * Lays a Version in the folder: its source, and beside it what an editor needs. What is there already stays, and what was
 * changed since `look` too, which is answered. The marker comes last, and says meanwhile that the folder is neither yet.
 * `source`: null leaves the source as it is.
 */
async function lay(
  ask: Ask,
  app: WorkspaceApp,
  look: Look,
  {
    version,
    source,
  }: { version: AppVersion | null; source: { hashes: Hashes; read(): Promise<AppSourceFile[]> } | null },
  always = false,
): Promise<string[]> {
  const reference = beside(version?.declaration ?? null).map(({ path, text }) => ({ path, data: Buffer.from(text) }));
  const hashes = Object.fromEntries(reference.map(({ path, data }) => [path, digest(data)]));
  const isThere = (path: string, sha256: string | undefined) => look.files.get(path)?.sha256 === sha256;
  const over = (path: string) => look.files.get(path)?.sha256 ?? null;

  const files: { path: string; data: Uint8Array }[] = reference.filter(({ path }) => !isThere(path, hashes[path]));
  const gone = Object.entries(look.made?.reference ?? {})
    .filter(([path, sha256]) => !(path in hashes) && isThere(path, sha256))
    .map(([path]) => path);
  if (source) {
    const missing = [...source.hashes].filter(([path, sha256]) => !isThere(SOURCE + path, sha256));
    const wanted = new Set(missing.map(([path]) => path));
    const all = wanted.size > 0 ? await source.read() : [];
    files.unshift(...all.flatMap(({ path, data }) => (wanted.has(path) ? [{ path: SOURCE + path, data }] : [])));
    gone.push(...sourceOf(look).flatMap(({ path }) => (source.hashes.has(path) ? [] : [SOURCE + path])));
  }

  const kept: string[] = [];
  const write = async (put: { path: string; data: Uint8Array }[], remove: string[] = []): Promise<void> => {
    const { kept: left = [] } = await ask({
      ...{ action: "write", remove: remove.map((path) => ({ path, over: over(path) ?? "" })) },
      files: put.map(({ path, data }) => ({
        ...{ path, base64: Buffer.from(data).toString("base64"), over: over(path) },
      })),
    });
    kept.push(...left);
  };
  let marked = over(MARKER);
  const mark = async (says: Omit<z.infer<typeof markerShape>, "app" | "handle">) => {
    const text = Buffer.from(`${JSON.stringify({ app: app.id, handle: app.handle, ...says }, null, 2)}\n`);
    if (marked === digest(text)) return;
    const file = { path: MARKER, base64: text.toString("base64"), over: marked };
    kept.push(...((await ask({ action: "write", remove: [], files: [file] })).kept ?? []));
    marked = digest(text);
  };
  const changesSource = [...files.map(({ path }) => path), ...gone].some((path) => path.startsWith(SOURCE));
  if (look.made && changesSource)
    await mark({
      version: look.made.version?.number ?? null,
      reference: look.made.reference,
      towards: version?.number ?? null,
    });
  if (gone.length > 0) await write([], gone);
  for (const batch of inBatches(files, ({ data }) => data.byteLength)) await write(batch);
  if (kept.length > 0 && !always) return kept;
  await mark({ version: version?.number ?? null, reference: hashes });
  return kept;
}

/** What one request or one answer carries. */
function inBatches<T>(all: readonly T[], sizeOf: (one: T) => number): T[][] {
  const batches: T[][] = [];
  let room = 0;
  for (const one of all) {
    if (sizeOf(one) > room || (batches.at(-1)?.length ?? 0) >= 500) {
      batches.push([]);
      room = APP_FOLDER_LIMITS.batchBytes;
    }
    batches.at(-1)?.push(one);
    room -= sizeOf(one);
  }
  return batches;
}

export interface FetchedApp {
  path: string;
  /** Where the folder that was there is now, with all that was in it. */
  aside: string | null;
  /** What in it was changed and isn't submitted: it is still there. */
  edits: string[];
  /** What had been changed though it is only read, and is as it was again. */
  anew: string[];
}

/** Puts a Version's source in the agent's folder of the app, and gives back where. */
export async function fetchApp(
  deps: ReadDeps,
  app: WorkspaceApp,
  ask: Ask,
  { version, setAside }: { version: AppVersion | null; setAside: boolean },
): Promise<FetchedApp> {
  let look = await lookAt(deps, app, ask);
  const willBe = await hashesOf(deps, version);
  const { made } = look;
  const were = made ? [made.version, ...(made.towards === undefined ? [] : [made.towards])] : [];
  const edits = edited(look, willBe, ...(await Promise.all(were.map((one) => hashesOf(deps, one)))));
  // It holds more than can be told, so something of somebody's may be among it.
  const isUnclear = look.full || (look.exists && !look.made && edits.length > 0);
  let aside: string | null = null;
  const isSame = made !== null && made.towards === undefined && made.version?.id === version?.id;
  if (setAside && look.exists) {
    aside = (await ask({ action: "aside" })).path;
    look = { ...look, exists: false, full: false, files: new Map(), others: [], made: null };
    edits.length = 0;
  } else if (isUnclear || (edits.length > 0 && !isSame)) {
    const what = look.full
      ? "holds more files than an app may have"
      : `has changes that were never submitted: ${names(edits)}`;
    throw new ConflictError(
      `${look.path} ${what}. Nothing was written. To keep them and get ${version ? `Version ${version.number}` : "an empty folder"} too, call fetch_app with set_aside: the folder gets another name, with everything that is in it.`,
      "workspace_app.unsubmitted",
    );
  }
  const anew = changedBeside(look);
  const source = isSame && edits.length > 0 ? null : { hashes: willBe, read: () => sourceFiles(deps, version) };
  const kept = await lay(ask, app, look, { version, source });
  if (kept.length > 0)
    throw new ConflictError(
      `Not everything could be written to ${look.path}: ${names(kept)} ${kept.length === 1 ? "is" : "are"} no plain file, or changed meanwhile, and stayed. Call fetch_app again, with set_aside if it stays so.`,
      CHANGED,
    );
  return { path: look.path, aside, edits, anew };
}
const CHANGED = "workspace_app.folder_changed";
const sourceFiles = async (deps: ReadDeps, version: AppVersion | null) =>
  version ? await appVersionFiles(deps, version, "source") : [];

export interface FolderSource {
  look: Look;
  base: number | null;
  files: AppSourceFile[];
  /** Of the source, against the Version it was made from. */
  changes: { added: string[]; changed: string[]; removed: string[] };
}

/** The source as the folder has it, or what is wrong with it. Throws where nothing can be submitted. */
export async function readFolder(
  deps: ReadDeps,
  app: WorkspaceApp,
  ask: Ask,
): Promise<{ problems: AppBuildProblem[] } | FolderSource> {
  const look = await lookAt(deps, app, ask);
  if (!look.exists)
    throw new NotFoundError(
      "You have no folder of this app on this computer: call fetch_app first.",
      "workspace_app.no_folder",
    );
  if (look.full)
    return {
      problems: [
        {
          ...{ kind: "limit", limit: "source_files" },
          text: `${look.path} holds more files than an app may have. Take out what isn't the app's. node_modules is left out by itself.`,
        },
      ],
    };
  if (!look.made)
    throw new ConflictError(
      `${look.path}/${MARKER} doesn't say what the folder was made from, so nothing can be submitted from it. Call fetch_app with set_aside: the folder gets another name, with everything in it, and you make the changes again in the new one.`,
      "workspace_app.no_folder",
    );
  if (look.made.towards !== undefined)
    throw new ConflictError(
      `The last fetch_app of ${look.path} didn't end, so what is in it is part of one Version and part of another. Nothing was submitted: call fetch_app again.`,
      "workspace_app.half_fetched",
    );
  const { version } = look.made;
  const newest = await appVersion(deps.db, app);
  if ((newest && changeOf(newest)) !== (version && changeOf(version))) throw staleBase(newest?.number ?? null);

  const source = sourceOf(look);
  const problems = [
    ...oddInSource(look).map(({ path, is }): AppBuildProblem => {
      const what = { link: LINK, special: "is no file but a device or a pipe", unreadable: "can't be read" }[is];
      return { kind: "path", file: path, text: `${path} ${what}. An app's source is plain files.` };
    }),
    ...sizeProblems(source),
  ];
  if (problems.length > 0) return { problems };

  const was = await hashesOf(deps, version);
  const isThere = new Set(source.map(({ path }) => path));
  const differs = source.filter(({ path, sha256 }) => was.get(path) !== sha256);
  const changes = {
    added: differs.flatMap(({ path }) => (was.has(path) ? [] : [path])),
    changed: differs.flatMap(({ path }) => (was.has(path) ? [path] : [])),
    removed: [...was.keys()].filter((path) => !isThere.has(path)),
  };
  if (differs.length === 0 && changes.removed.length === 0)
    throw new ValidationError(
      `Nothing in ${look.path}/${EDITED} is different from ${version ? `Version ${version.number}` : "an empty app"}, so nothing was built.${notSubmitted(look)}`,
      "workspace_app.no_changes",
    );

  const files: AppSourceFile[] = (await sourceFiles(deps, version)).filter(
    ({ path }) => isThere.has(path) && !changes.changed.includes(path),
  );
  for (const batch of inBatches(differs, ({ size }) => size)) {
    const { read = [] } = await ask({ action: "read", paths: batch.map(({ path }) => SOURCE + path) });
    for (const [i, { path, sha256 }] of batch.entries()) {
      const { base64, why } = read[i] ?? {};
      if (why === "secret")
        return {
          problems: [
            {
              ...{ kind: "secret", file: path },
              text: `${path} holds one of the secrets this computer keeps for you, and source never holds one. Declare it as a secret() of an account, and whoever connects the account types it in.`,
            },
          ],
        };
      const data = base64 === undefined ? null : new Uint8Array(Buffer.from(base64, "base64"));
      if (!data || digest(data) !== sha256)
        throw new ConflictError(
          `${JSON.stringify(path)} changed while the folder was read, so nothing was submitted. Let whatever writes there end, and submit it again.`,
          CHANGED,
        );
      files.push({ path, data });
    }
  }
  return { look, base: version?.number ?? null, files, changes };
}
const LINK = "is a link, or the same file has another name somewhere else, and none is followed";

/** What we wrote beside the source and is no longer so. */
const changedBeside = ({ files, made }: Look) =>
  Object.entries(made?.reference ?? {}).flatMap(([path, sha256]) => (files.get(path)?.sha256 === sha256 ? [] : [path]));

/** What in the folder was changed or added and is no part of the app, for whoever thinks that it was submitted. */
export function notSubmitted(look: Look): string {
  const { files, others, made, path } = look;
  const ours = made?.reference ?? {};
  const changed = changedBeside(look);
  const strays = [...files.keys(), ...others.map((one) => one.path)].filter(
    (at) => at !== MARKER && at !== EDITED && !at.startsWith(SOURCE) && !(at in ours),
  );
  return [
    ...(changed.length > 0
      ? [
          `\nYou changed ${names(changed)}: the settings and what is in ${REFERENCE}/ are only read, and no change to them is submitted. fetch_app writes them anew.`,
        ]
      : []),
    ...(strays.length > 0 ? [`\nOutside ${path}/${EDITED}, and so no part of the app: ${names(strays.sort())}.`] : []),
  ].join("");
}

/** After a submit was kept: the folder is that Version's from now on, with what the build made of it. */
export async function settleFolder(
  deps: ReadDeps,
  app: WorkspaceApp,
  ask: Ask,
  { look, version }: { look: Look; version: AppVersion },
): Promise<void> {
  const hashes = await hashesOf(deps, version);
  await lay(ask, app, look, { version, source: { hashes, read: () => sourceFiles(deps, version) } }, true);
}

/** What was submitted, by its names. */
export const submittedText = ({ added, changed, removed }: FolderSource["changes"]) =>
  [
    ...(changed.length > 0 ? [`changed ${names(changed)}`] : []),
    ...(added.length > 0 ? [`new ${names(added)}`] : []),
    ...(removed.length > 0 ? [`deleted ${names(removed)}`] : []),
  ].join("; ");
