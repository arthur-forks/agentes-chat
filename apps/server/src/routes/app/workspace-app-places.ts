import { appsInChannel, appsOfFile, NotFoundError, shareFileWithApps } from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

export const AppPlaceKind = z.enum(["channel", "folder", "wiki"]).openapi({
  description:
    "`channel`: its messages, their files and its tasks. `folder`: files of the Drive. `wiki`: the open pages.",
});
/** What an app may make in the workspace, each kind approved by itself. */
export const AppMakes = z.enum(["files", "pages", "tasks"]).openapi({
  description: "`files`: files of the Drive. `pages`: wiki pages.",
});

const Here = {
  id: z.uuid(),
  handle: z.string(),
  name: z.string(),
  owner: z.string().nullable().openapi({ description: "Who answers for it" }),
};
const ChannelApps = z
  .object({
    apps: z.array(
      z.object({
        ...Here,
        opens: z.boolean().openapi({ description: "Whether I may use it" }),
        messages: z.boolean().openapi({ description: "It reads what is said there, and does not only post" }),
        history: z.boolean().openapi({ description: "It reads what was said before it was approved too" }),
        posts: z.boolean().openapi({ description: "It posts there" }),
        lentBy: z.array(z.string()).openapi({
          description: "Whoever has it read there in their name, also while they are away, by name",
        }),
        paused: z.boolean(),
      }),
    ),
  })
  .openapi("ChannelWorkspaceApps");
const FileApps = z
  .object({ apps: z.array(z.object({ ...Here, shared: z.boolean() })) })
  .openapi("FileWorkspaceApps", { description: "Those it is shared with, and those I could share it with" });

/** Where people are, the Workspace apps that read there (ADR 0409 §6): a channel's, and those a file is shared with. */
export function workspaceAppPlacesRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const { db } = deps;
  /** With apps off nothing reads anything. */
  const isOn = () => Boolean(deps.extras?.appSandbox);

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/channels/{channelId}/workspace-apps",
      tags,
      security,
      summary: "The apps that read a channel",
      request: { params: OrgParams.extend({ channelId: z.uuid() }) },
      responses: { 200: json(ChannelApps), ...errors },
    }),
    async (c) => {
      const { orgId, channelId } = c.req.valid("param");
      return c.json({ apps: isOn() ? await appsInChannel(db, orgId, c.get("user").id, channelId) : [] }, 200);
    },
  );

  const FileParams = OrgParams.extend({ artifactId: z.uuid() });
  const path = "/organizations/{orgId}/artifacts/{artifactId}/workspace-apps";
  app.openapi(
    createRoute({
      method: "get",
      path,
      tags,
      security,
      summary: "The apps a file is shared with, and those it could be",
      request: { params: FileParams },
      responses: { 200: json(FileApps), ...errors },
    }),
    async (c) => {
      const { orgId, artifactId } = c.req.valid("param");
      return c.json({ apps: isOn() ? await appsOfFile(db, orgId, c.get("user").id, artifactId) : [] }, 200);
    },
  );
  app.openapi(
    createRoute({
      method: "put",
      path,
      tags,
      security,
      summary: "Share a file with these apps and no other, to view; whoever may share it may",
      request: {
        params: FileParams,
        body: {
          content: { "application/json": { schema: z.object({ apps: z.array(z.uuid()).max(200) }) } },
          required: true,
        },
      },
      responses: { 200: json(FileApps), ...errors },
    }),
    async (c) => {
      const artifacts = deps.extras?.artifacts;
      if (!artifacts || !isOn()) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
      const { orgId, artifactId } = c.req.valid("param");
      const apps = await shareFileWithApps(artifacts, orgId, c.get("user").id, artifactId, c.req.valid("json").apps);
      return c.json({ apps }, 200);
    },
  );

  return app;
}
