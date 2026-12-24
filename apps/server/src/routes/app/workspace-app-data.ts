import {
  appDownloadFile,
  appFolders,
  appsWithData,
  appTables,
  askAppDownload,
  deletedAppFiles,
  restoreAppFiles,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { storedFile } from "../../http/stored-file";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const Download = z
  .object({
    state: z.enum(["making", "ready", "failed"]),
    folder: z.string().nullable().openapi({ description: "Of files, the one folder it is of. Null: all there is." }),
    leftOut: z.number().int().openapi({ description: "Files the storage had lost, which aren't in it" }),
    size: z.number().nullable().openapi({ description: "Bytes of the zip, once ready." }),
    createdAt: z.iso.datetime().openapi({ description: "When it was asked for" }),
    expiresAt: z.iso.datetime().openapi({ description: "When it goes." }),
  })
  .openapi("WorkspaceAppDownload");
const Apps = z
  .object({
    apps: z.array(
      z.object({
        id: z.uuid(),
        name: z.string(),
        handle: z.string(),
        mine: z.boolean().openapi({ description: "Whether it is this person's own." }),
        tables: z
          .object({
            bytes: z.number().openapi({ description: "What they take, as last read" }),
            download: Download.nullable().openapi({ description: "The last this person asked for, until it goes" }),
          })
          .nullable()
          .openapi({ description: "Null: it has none" }),
        files: z
          .object({ count: z.number().int(), bytes: z.number(), download: Download.nullable() })
          .nullable()
          .openapi({ description: "The files it keeps for itself. Null: it has none" }),
      }),
    ),
  })
  .openapi("WorkspaceAppsData");

const Tables = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    tables: z
      .array(
        z.object({
          name: z.string(),
          rows: z.number().int().nullable().openapi({ description: "Null: it couldn't be counted in time." }),
          more: z.boolean().openapi({ description: "It has more than `rows`, where counting stops." }),
          bytes: z.number().openapi({ description: "With its indexes" }),
        }),
      )
      .nullable()
      .openapi({ description: "Null: its database failed the server's check, and nobody reads it." }),
    files: z
      .object({
        count: z.number().int(),
        bytes: z.number(),
        folders: z.boolean().openapi({ description: "Some are in a folder" }),
      })
      .openapi({ description: "The files it keeps for itself, and what they take" }),
  })
  .openapi("WorkspaceAppTables");

const PATH_CHARS = 512;
/** A folder of an app's files: its whole path, which ends in a slash. */
const Folder = z.string().max(PATH_CHARS).endsWith("/");
const Folders = z
  .object({
    folders: z.array(z.string()).openapi({ description: "Each by its whole path, which ends in a slash" }),
    next: z.string().nullable().openapi({ description: "`after` of the next page. Null: this is the last one" }),
  })
  .openapi("WorkspaceAppFolders");
const Deleted = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    asOf: z.iso.datetime().openapi({ description: "`before` of a restore of all of them" }),
    count: z.number().int().openapi({ description: "How many there are in all, of what was looked for" }),
    files: z.array(
      z.object({
        id: z.uuid(),
        path: z.string(),
        type: z.string(),
        size: z.number(),
        deletedAt: z.iso.datetime(),
        until: z.iso.datetime().openapi({ description: "From then on it can't be restored" }),
      }),
    ),
    next: z.string().nullable().openapi({ description: "`after` of the next page. Null: this is the last one" }),
  })
  .openapi("WorkspaceAppDeletedFiles");
const Restore = z.union([
  z.object({ id: z.uuid() }).strict(),
  z
    .object({
      find: z.string().max(PATH_CHARS).openapi({ description: "Any part of a path. Empty: all of them" }),
      before: z.iso.datetime().openapi({ description: "`asOf` of the list that was read: none deleted since" }),
    })
    .strict(),
]);
const Restored = z
  .object({
    restored: z.number().int(),
    numbered: z.number().int().openapi({ description: "Of those, how many got a number: a file was at their path" }),
    path: z.string().nullable().openapi({ description: "Where it is now, of one asked for by its id" }),
    left: z.number().int().openapi({ description: "Still to restore of what was asked for: ask again" }),
  })
  .openapi("WorkspaceAppRestoredFiles");

const AppParams = OrgParams.extend({ appId: z.uuid() });
const NamedParams = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });

const downloadOf = ({
  state,
  folder,
  leftOut,
  size,
  createdAt,
  expiresAt,
}: Awaited<ReturnType<typeof askAppDownload>>): z.infer<typeof Download> => ({
  state,
  folder,
  leftOut,
  size,
  createdAt: createdAt.toISOString(),
  expiresAt: expiresAt.toISOString(),
});

/**
 * What a Workspace app keeps, for its owner and who manages the workspace's apps. They ask for a zip of all its tables (ADR
 * 0404 §12) or of its files (ADR 0415 §11) and fetch it once it is written: open on a hold and while the workspace waits to
 * be deleted (`OPEN_WHILE_DELETING`). A file its code deleted is restored for some days (ADR 0415 §10).
 */
export function workspaceAppDataRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const files = () => {
    const blobs = deps.extras?.artifacts?.blobs;
    if (!blobs) throw new Error("artifacts are not configured on this server");
    return { db: deps.db, blobs };
  };
  const tags = ["Workspace apps"];

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-data",
      tags,
      security,
      summary: "The apps whose data I may take out",
      description:
        "Those that have tables or files: my own, and for who manages the workspace's apps every one of the workspace.",
      request: { params: OrgParams },
      responses: { 200: json(Apps), ...errors },
    }),
    async (c) => {
      const userId = c.get("user").id;
      const apps = await appsWithData(deps.db, { orgId: c.req.valid("param").orgId, userId });
      return c.json(
        {
          apps: apps.map(({ ownerUserId, tables, files, ...app }) => ({
            ...app,
            mine: ownerUserId === userId,
            tables: tables && { ...tables, download: tables.download && downloadOf(tables.download) },
            files: files && { ...files, download: files.download && downloadOf(files.download) },
          })),
        },
        200,
      );
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/tables",
      tags,
      security,
      summary: "What an app keeps: its tables, how many rows each has and its bytes, and how many files",
      description: "For its owner and whoever manages the workspace's apps. Never a row: those leave by the download.",
      request: { params: NamedParams },
      responses: { 200: json(Tables), ...errors },
    }),
    async (c) => c.json(await appTables(deps.db, { ...c.req.valid("param"), userId: c.get("user").id }), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{appId}/download",
      tags,
      security,
      summary: "Ask for a zip of all of an app's tables",
      description:
        "A JSON-lines file for each table, written by a job. While one is being written, answers that one; else the new one takes the last one's place. Kept a day, for whoever asked alone, and recorded in the audit log.",
      request: { params: AppParams },
      responses: { 202: { ...json(Download), description: "Being written" }, ...errors },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      return c.json(downloadOf(await askAppDownload(files(), { orgId, appId, userId: c.get("user").id })), 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{appId}/download",
      tags,
      security,
      summary: "The zip I asked for",
      description: "404 `workspace_app.no_download` until it is ready, and once it went.",
      request: { params: AppParams },
      responses: {
        200: { description: "The zip", content: { "application/zip": { schema: z.string() } } },
        302: { description: "The bucket's short-lived link, for a browser's own download" },
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const file = await appDownloadFile(files(), { orgId, appId, userId: c.get("user").id });
      return (await storedFile(c, file, false)) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{appId}/files/download",
      tags,
      security,
      summary: "Ask for a zip of an app's files, all of them or one folder's",
      description:
        "As the one of its tables, beside it. While one is being written, answers that one, whatever its folder. 404 `workspace_app.file_gone` for a folder without files.",
      request: {
        params: AppParams,
        body: { content: { "application/json": { schema: z.object({ folder: Folder.optional() }) } }, required: true },
      },
      responses: { 202: { ...json(Download), description: "Being written" }, ...errors },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const asked = { orgId, appId, userId: c.get("user").id, what: "files" as const };
      return c.json(downloadOf(await askAppDownload(files(), { ...asked, folder: c.req.valid("json").folder })), 202);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{appId}/files/download",
      tags,
      security,
      summary: "The zip of files I asked for",
      description: "404 `workspace_app.no_download` until it is ready, and once it went.",
      request: { params: AppParams },
      responses: {
        200: { description: "The zip", content: { "application/zip": { schema: z.string() } } },
        302: { description: "The bucket's short-lived link, for a browser's own download" },
        ...errors,
      },
    }),
    async (c) => {
      const { orgId, appId } = c.req.valid("param");
      const file = await appDownloadFile(files(), { orgId, appId, userId: c.get("user").id, what: "files" });
      return (await storedFile(c, file, false)) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/folders",
      tags,
      security,
      summary: "The folders of an app's files, a level at a time",
      description: "For its owner and whoever manages the workspace's apps, to take one of them out.",
      request: {
        params: NamedParams,
        query: z.object({
          in: Folder.optional().openapi({ description: "The folder to look in. None: the first level" }),
          after: Folder.optional(),
        }),
      },
      responses: { 200: json(Folders), ...errors },
    }),
    async (c) => {
      const { in: inside, after } = c.req.valid("query");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await appFolders(deps.db, asking, { inside, after }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/deleted-files",
      tags,
      security,
      summary: "The files an app deleted in the last 7 days",
      description:
        "For its owner and whoever manages the workspace's apps, the last deleted first. A file another took the place of isn't one.",
      request: {
        params: NamedParams,
        query: z.object({
          find: z.string().max(PATH_CHARS).optional().openapi({ description: "Any part of a path, whatever its case" }),
          after: z.string().max(4096).optional(),
        }),
      },
      responses: { 200: json(Deleted), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      const { app, asOf, count, files, next } = await deletedAppFiles(deps, asking, c.req.valid("query"));
      const inWords = files.map(({ deletedAt, until, ...file }) => ({
        ...file,
        deletedAt: deletedAt.toISOString(),
        until: until.toISOString(),
      }));
      return c.json({ app, asOf: asOf.toISOString(), count, files: inWords, next }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/deleted-files/restore",
      tags,
      security,
      summary: "Restore a deleted file, or all that were found",
      description:
        "Nothing is written over: where a file is at its path by now, it gets a number to its name. 404 `workspace_app.file_gone` once its days are over, 409 `storage.full`, 409 `workspace_app.full`. Recorded in the audit log.",
      request: {
        params: NamedParams,
        body: { content: { "application/json": { schema: Restore } }, required: true },
      },
      responses: { 200: json(Restored), ...errors },
    }),
    async (c) => {
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      const which = c.req.valid("json");
      const at = { ...files(), appDatabases: deps.extras?.appDatabases };
      return c.json(
        await restoreAppFiles(at, asking, "id" in which ? which : { ...which, before: new Date(which.before) }),
        200,
      );
    },
  );

  return app;
}
