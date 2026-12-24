import {
  attachmentDisposition,
  openPageFile,
  PART_LINKS_MAX,
  pagePicture,
  pageSoundLength,
  pageUpload,
  startPageUpload,
  THUMB_WIDTHS,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { readResponse } from "../../http/byte-range";
import { readBytes } from "../../http/read-bytes";
import { type AppDeps, body, createAppRouter, errors, json, noContent, requireSession, security } from "./context";
import { FileUpload, PartLinks } from "./file-uploads";
import { AppParams, pageDeps } from "./workspace-apps";

const tags = ["Workspace apps"];
/** Longer than any the server makes: a folder's holds a path of the app's. */
const Ref = z.string().min(1).max(4000);
const RefParams = AppParams.extend({
  ref: Ref.openapi({ description: "What stands for the file, as an answer of the app's to you had it" }),
});
const UploadParams = AppParams.extend({ uploadId: z.uuid() });

const AddedFile = z
  .object({
    path: z.string().openapi({ description: "Where it is in the app's files: under a free name, never another's" }),
    name: z.string(),
    type: z.string().openapi({ description: "By what its bytes are" }),
    size: z.number().int(),
    width: z.number().int().optional(),
    height: z.number().int().optional(),
  })
  .openapi("WorkspaceAppAddedFile");

/**
 * The files of an app's page (ADR 0415 §5, §6). A page itself reaches none of these: its host asks, and hands it a small
 * picture's bytes or the path of what a person added, and no more.
 */
export function workspaceAppPageFileRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const page = () => pageDeps(deps);

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/files/{ref}",
      tags,
      summary: "A file that an app showed you, always as a download",
      description:
        "404 `workspace_app.file_gone`: it was replaced or deleted since, or it was never shown to you. 409 `workspace_app.file_ref_over`: it was shown more than an hour ago.",
      security,
      request: { params: RefParams },
      responses: {
        200: { description: "Its bytes", content: { "application/octet-stream": { schema: z.string() } } },
        206: { description: "The part of them that `Range` asks for" },
        416: { description: "No such part" },
        ...errors,
      },
    }),
    async (c) => {
      const { ref, ...its } = c.req.valid("param");
      const file = await openPageFile(page(), { ...its, userId: c.get("user").id }, ref);
      return readResponse(file, c.req.header("range"), {
        "content-type": file.type,
        // As every upload of the product's is served: whatever it holds, no browser runs it.
        "content-disposition": attachmentDisposition(file.name),
        "x-content-type-options": "nosniff",
        "content-security-policy": "sandbox; default-src 'none'; frame-ancestors 'none'",
        "cross-origin-resource-policy": "same-origin",
        "cache-control": "private, no-store",
      });
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/files/{ref}/about",
      tags,
      summary: "What a file that an app showed you is, to open it",
      security,
      request: { params: RefParams },
      responses: {
        200: json(z.object({ name: z.string(), type: z.string(), size: z.number().int() })),
        ...errors,
      },
    }),
    async (c) => {
      const { ref, ...its } = c.req.valid("param");
      const { name, type, size } = await openPageFile(page(), { ...its, userId: c.get("user").id }, ref);
      return c.json({ name, type, size }, 200, { "cache-control": "private, no-store" });
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/files/{ref}/picture",
      tags,
      summary: "A picture that an app showed you, made small enough for its page to draw",
      security,
      request: {
        params: RefParams,
        query: z.object({
          width: z
            .enum(THUMB_WIDTHS.map(String) as [string, ...string[]])
            .openapi({ description: "The most it is wide and high" }),
        }),
      },
      responses: {
        200: json(
          z.object({
            webp: z
              .string()
              .nullable()
              .openapi({ description: "In base64. `null`: it is no picture that can be small" }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { ref, ...its } = c.req.valid("param");
      const width = Number(c.req.valid("query").width) as (typeof THUMB_WIDTHS)[number];
      const small = await pagePicture(page(), { ...its, userId: c.get("user").id }, ref, width);
      const webp = small && Buffer.from(small.buffer, small.byteOffset, small.byteLength).toString("base64");
      return c.json({ webp }, 200, { "cache-control": "private, no-store" });
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/files/{ref}/length",
      tags,
      summary: "How long a sound that an app showed you plays",
      security,
      request: { params: RefParams },
      responses: {
        200: json(
          z.object({
            durationMs: z
              .number()
              .int()
              .nullable()
              .openapi({ description: "`null`: its bytes don't say, or it is no sound" }),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => {
      const { ref, ...its } = c.req.valid("param");
      const durationMs = await pageSoundLength(page(), { ...its, userId: c.get("user").id }, ref);
      return c.json({ durationMs }, 200, { "cache-control": "private, no-store" });
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/uploads",
      tags,
      summary: "Start adding a file to an app, in parts, where its page may take one from you",
      description:
        "Everything that could refuse the file is checked here: whether you may use the app and it acts (`workspace_app.paused`), the size (`workspace_app.file_too_large`), and the workspace's room (`storage.full`), which is kept for it.",
      security,
      request: {
        params: AppParams,
        body: body(
          z.object({
            to: Ref.openapi({
              description: "What stands for the app's folder, as an answer of the app's to you had it",
            }),
            name: z.string().min(1).max(255),
            size: z.number().int().min(0),
            contentType: z.string().max(200).nullish(),
          }),
        ),
      },
      responses: { 201: json(FileUpload, "Started"), ...errors },
    }),
    async (c) => {
      const { contentType, ...file } = c.req.valid("json");
      const asking = { ...c.req.valid("param"), userId: c.get("user").id };
      return c.json(await startPageUpload(page(), asking, { ...file, type: contentType ?? undefined }), 201);
    },
  );

  const upload = (c: { get: (key: "user") => { id: string } }, params: z.infer<typeof UploadParams>) => {
    const { uploadId, ...its } = params;
    return pageUpload(page(), { ...its, userId: c.get("user").id }, uploadId);
  };

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/uploads/{uploadId}",
      tags,
      summary: "What arrived of a file you are adding to an app",
      security,
      request: { params: UploadParams },
      responses: { 200: json(FileUpload), ...errors },
    }),
    async (c) => c.json(await upload(c, c.req.valid("param")).soFar(), 200),
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/uploads/{uploadId}/links",
      tags,
      summary: "Signed links that take its parts straight to the bucket",
      security,
      request: {
        params: UploadParams,
        body: body(z.object({ parts: z.array(z.number().int().min(1)).min(1).max(PART_LINKS_MAX) })),
      },
      responses: { 200: json(PartLinks), ...errors },
    }),
    async (c) => {
      const links = await upload(c, c.req.valid("param")).links(c.req.valid("json").parts);
      return c.json({ links }, 200, { "cache-control": "private, no-store" });
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/uploads/{uploadId}/parts/{number}",
      tags,
      summary: "One part of it through this server, as `application/octet-stream`",
      security,
      request: { params: UploadParams.extend({ number: z.coerce.number().int().min(1) }) },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      const { number, ...params } = c.req.valid("param");
      await upload(c, params).take(number, (bytes) => readBytes(c.req.raw, bytes));
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/uploads/{uploadId}/finish",
      tags,
      summary: "Put its parts together: from then on it is the app's. Asked again, the same file",
      security,
      request: { params: UploadParams },
      responses: { 200: json(AddedFile), ...errors },
    }),
    async (c) => c.json(await upload(c, c.req.valid("param")).finish(), 200),
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/workspace-apps/{app}/page/uploads/{uploadId}",
      tags,
      summary: "Give up a file you are adding: its parts and its room go back",
      security,
      request: { params: UploadParams },
      responses: { ...noContent, ...errors },
    }),
    async (c) => {
      await upload(c, c.req.valid("param")).cancel();
      return c.body(null, 204);
    },
  );

  return app;
}
