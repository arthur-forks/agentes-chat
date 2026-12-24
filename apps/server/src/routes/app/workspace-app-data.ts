import { appDownloadFile, appsWithData, appTables, askAppDownload } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { storedFile } from "../../http/stored-file";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const Download = z
  .object({
    state: z.enum(["making", "ready", "failed"]),
    size: z.number().nullable().openapi({ description: "Bytes of the zip, once ready." }),
    createdAt: z.iso.datetime().openapi({ description: "When it was asked for: the tables stand as of then." }),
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
        bytes: z.number().openapi({ description: "What its tables take, as last read." }),
        download: Download.nullable().openapi({ description: "The last this person asked for, until it goes." }),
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
    download: Download.nullable().openapi({ description: "The last this person asked for, until it goes." }),
  })
  .openapi("WorkspaceAppTables");

const AppParams = OrgParams.extend({ appId: z.uuid() });

const downloadOf = ({
  state,
  size,
  createdAt,
  expiresAt,
}: Awaited<ReturnType<typeof askAppDownload>>): z.infer<typeof Download> => ({
  state,
  size,
  createdAt: createdAt.toISOString(),
  expiresAt: expiresAt.toISOString(),
});

/**
 * Taking a Workspace app's data out (ADR 0404 §12): its owner, or who manages the workspace's apps, asks for a zip of all its tables and
 * fetches it once it is written. Open on a hold and while the workspace waits to be deleted (`OPEN_WHILE_DELETING`).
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
        "Those that have tables: my own, and for who manages the workspace's apps every one of the workspace.",
      request: { params: OrgParams },
      responses: { 200: json(Apps), ...errors },
    }),
    async (c) => {
      const userId = c.get("user").id;
      const apps = await appsWithData(deps.db, { orgId: c.req.valid("param").orgId, userId });
      return c.json(
        {
          apps: apps.map(({ id, name, handle, ownerUserId, bytes, download }) => ({
            id,
            name,
            handle,
            mine: ownerUserId === userId,
            bytes,
            download: download && downloadOf(download),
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
      summary: "What an app keeps: its tables, how many rows each has and its bytes",
      description: "For its owner and whoever manages the workspace's apps. Never a row: those leave by the download.",
      request: {
        params: OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) }),
      },
      responses: { 200: json(Tables), ...errors },
    }),
    async (c) => {
      const found = await appTables(deps.db, { ...c.req.valid("param"), userId: c.get("user").id });
      return c.json({ ...found, download: found.download && downloadOf(found.download) }, 200);
    },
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

  return app;
}
