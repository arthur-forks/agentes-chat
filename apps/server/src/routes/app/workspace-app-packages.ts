import { APP_PACKAGE_BYTES } from "@agenteschat/adapters";
import {
  APP_HANDLE_CHARS,
  exportAppPackage,
  importAppPackage,
  lookAtAppPackage,
  ValidationError,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { bodyLimit } from "hono/body-limit";
import { apiError, ErrorResponse, errorResponse } from "../../http/errors";
import { SLOW_ANSWER, slowJson } from "../../http/slow-json";
import {
  type AppDeps,
  createAppRouter,
  errors,
  json,
  MULTIPART_SLACK_BYTES,
  OrgParams,
  requireSession,
  security,
  zipHeaders,
} from "./context";
import {
  AppNotLive,
  AppVersionChanges,
  AppVersionWaitsFor,
  VersionNumber,
  withAppBuilds,
} from "./workspace-app-versions";

const NotBuilt = z
  .object({
    ok: z.literal(false),
    problems: z.array(
      z.object({
        kind: z.string(),
        text: z
          .string()
          .openapi({ description: "For whoever wrote the source, as the compiler or the runtime put it" }),
        file: z.string().optional(),
        line: z.number().int().optional(),
        limit: z.string().optional(),
      }),
    ),
  })
  .openapi("WorkspaceAppPackageNotBuilt");
const Look = z
  .object({
    ok: z.literal(true),
    says: z.object({ name: z.string(), version: z.number().int() }).openapi({
      description: "What the file says of itself, which nobody checked. All the rest is of what was built from it.",
    }),
    app: z.object({ name: z.string(), description: z.string(), language: z.string() }),
    declares: z.array(AppVersionChanges).openapi({ description: "All it declares, each as something new" }),
    unserved: z.array(AppVersionWaitsFor).openapi({
      description: "What it declares that this server gives no app yet: until it does, the app doesn't go live.",
    }),
    migrations: z.number().int().openapi({ description: "How many App migrations make its tables" }),
    packages: z.array(z.object({ name: z.string(), version: z.string() })),
    packagesMore: z.number().int().openapi({ description: "How many more npm packages those bring" }),
    files: z.array(
      z.object({
        path: z.string(),
        size: z.number().int(),
        text: z.string().nullable().openapi({ description: "`null`: it isn't text, or with `cut` too much to send" }),
        cut: z.boolean().openapi({ description: "There is more of it than `text`." }),
      }),
    ),
    copy: z
      .object({
        handle: z.string().openapi({ description: "The handle it gets unless another is given" }),
        refusal: ErrorResponse.shape.error.nullable().openapi({ description: "Why I can have no such app now" }),
      })
      .openapi({ description: "Kept as an app of its own" }),
    yours: z
      .array(z.object({ id: z.uuid(), handle: z.string(), name: z.string(), version: z.number().int() }))
      .openapi({
        description:
          "My apps that it says it is of, with the number of each one's newest Version: it may be the next one there.",
      }),
  })
  .openapi("WorkspaceAppPackageLook");
const Kept = z
  .object({
    ok: z.literal(true),
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    version: z.number().int(),
    live: z.boolean(),
    problem: AppNotLive.optional().openapi({ description: "Its App migrations failed as it was to go live." }),
  })
  .openapi("WorkspaceAppPackageKept");
/** An answer that began before the build ended says in its body what went wrong after. */
const slow = <T extends z.ZodType>(of: T) => json(z.union([of, NotBuilt, ErrorResponse]));

const file = z.any().openapi({ type: "string", format: "binary", description: "The App package's `.zip`" });
const form = <T extends z.ZodRawShape>(shape: T) => ({
  required: true,
  content: { "multipart/form-data": { schema: z.object({ file, ...shape }) } },
});
const bytesOf = async (given: unknown) => {
  if (!(given instanceof File)) throw new ValidationError("send the file in the field file", "artifact.file_required");
  return new Uint8Array(await given.arrayBuffer());
};

/**
 * Apps moved as App packages (ADR 0403 §11): one Version's source taken out by its owner and whoever holds `manage_apps`,
 * and a file brought in by whoever may build apps. Bringing one in builds it here first, with nothing kept, to show what
 * it declares, and again as it is kept: what is kept is what this server built from the file it was sent then.
 */
export function workspaceAppPackagesRoutes(deps: AppDeps, slowly = SLOW_ANSWER) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const maxMb = APP_PACKAGE_BYTES / 1024 / 1024;
  for (const path of [
    "/organizations/:orgId/workspace-app-packages",
    "/organizations/:orgId/workspace-app-packages/look",
  ])
    app.use(
      path,
      bodyLimit({
        maxSize: APP_PACKAGE_BYTES + MULTIPART_SLACK_BYTES,
        onError: (c) =>
          apiError(c, 413, "workspace_app.package_too_large", `The App package is too large (max ${maxMb} MB)`, {
            maxMb,
          }),
      }),
    );
  const tags = ["Workspace apps"];
  const slowNote =
    "A build may take minutes: past the first seconds the answer is a 200 that sends spaces until it is done, and an error from then on is in its body, as `error`.";

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-app-packages/look",
      tags,
      security,
      summary: "Build an App package and see what it declares, with nothing kept",
      description: slowNote,
      request: { params: OrgParams, body: form({}) },
      responses: { 200: slow(Look), 413: errorResponse("The file is too large"), ...errors },
    }),
    async (c) => {
      const importing = { orgId: c.req.valid("param").orgId, userId: c.get("user").id };
      const bytes = await bytesOf(c.req.valid("form").file);
      const look = (signal: AbortSignal) => lookAtAppPackage(withAppBuilds(deps), importing, bytes, signal);
      return (await slowJson(c, look, deps.log, slowly)) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-app-packages",
      tags,
      security,
      summary: "Bring an app in from an App package",
      description: `It is built here and kept as a Draft of mine with nothing approved, or with \`into\` as the next Version of an app of mine that it is of. ${slowNote}`,
      request: {
        params: OrgParams,
        body: form({
          into: z.uuid().optional().openapi({ description: "The app it is the next Version of" }),
          handle: z.string().min(1).max(APP_HANDLE_CHARS).optional().openapi({
            description: "The handle of an app of its own. Left out, it comes from the name.",
          }),
        }),
      },
      responses: { 200: slow(Kept), 413: errorResponse("The file is too large"), ...errors },
    }),
    async (c) => {
      const importing = { orgId: c.req.valid("param").orgId, userId: c.get("user").id };
      const { file, into, handle } = c.req.valid("form");
      const bytes = await bytesOf(file);
      const bring = async (signal: AbortSignal) => {
        const kept = await importAppPackage(withAppBuilds(deps), importing, bytes, { into, handle, signal });
        if (!kept.ok) return kept;
        const { id, handle: its, name } = kept.app;
        const { version, live, heldBack } = kept.answer;
        return { ok: true, app: { id, handle: its, name }, version: version.number, live, problem: notLive(heldBack) };
      };
      return (await slowJson(c, bring, deps.log, slowly)) as never;
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/versions/{version}/package",
      tags,
      security,
      summary: "Download a Version of an app as an App package",
      description:
        "Its source, with no data, no file, no account and nothing that was approved. Ask with `check=1` first: a browser saves a refused download as a file.",
      request: {
        params: OrgParams.extend({
          app: z.string().max(64).openapi({ description: "Its handle or its id" }),
          version: z.coerce.number().pipe(VersionNumber),
        }),
        query: z.object({
          check: z.literal("1").optional().openapi({ description: "Only whether it can be downloaded, and its name." }),
        }),
      },
      responses: {
        200: {
          description: "The zip, or with `check` its name",
          content: {
            "application/zip": { schema: z.string().openapi({ format: "binary" }) },
            "application/json": { schema: z.object({ name: z.string() }) },
          },
        },
        ...errors,
      },
    }),
    async (c) => {
      const { version, ...of } = c.req.valid("param");
      const check = c.req.valid("query").check !== undefined;
      const asking = { ...of, userId: c.get("user").id };
      const { name, bytes } = await exportAppPackage(withAppBuilds(deps), asking, version, { check });
      return check ? c.json({ name }, 200) : c.body(bytes as Uint8Array<ArrayBuffer>, 200, zipHeaders(name));
    },
  );

  return app;
}

/** Why it isn't live, where that is more than what its page asks for. */
function notLive(
  held: { why: string; text: string; file?: string } | undefined,
): z.infer<typeof AppNotLive> | undefined {
  const { success, data } = AppNotLive.safeParse(held);
  return success ? data : undefined;
}
