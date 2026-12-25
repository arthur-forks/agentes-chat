/**
 * The two tools an agent on a computer edits an app's source as files with (ADR 0412 §2), beside the ones every agent builds
 * with (`tools.ts`), which give them who asks and how a change ends. What they do with the folder is `folder.ts`.
 */
import { APP_DESCRIPTION_CHARS } from "@agenteschat/adapters";
import { EDITED, REFERENCE } from "@agenteschat/adapters/app-sandbox/editor";
import { NotFoundError } from "../errors";
import type { MachineCaller } from "../machine-hub";
import { APPS_BUILD_SCOPE } from "../tools/scopes";
import type { ToolContext, ToolDefinition, ToolOutput } from "../tools/types";
import { appVersion, editableApp } from "./apps";
import {
  appFolder,
  type FolderSource,
  fetchApp,
  notSubmitted,
  readFolder,
  settleFolder,
  submittedText,
} from "./folder";
import type { Submitting } from "./tools";
import { type AppVersion, type AppVersionDeps, submitAppVersion } from "./versions";

interface Beside {
  guarded(run: (input: Record<string, unknown>, ctx: ToolContext) => Promise<ToolOutput>): ToolDefinition["execute"];
  asker(ctx: ToolContext): Promise<string>;
  submitted(ctx: ToolContext, submitting: Submitting): Promise<ToolOutput>;
  at(ctx: ToolContext): AppVersionDeps;
  appRef: Record<string, unknown>;
  hub: MachineCaller;
}

/** How long the folder may take to become the Version just kept: the brain waits for the answer meanwhile. */
const SETTLE_MS = 10_000;
const str = (value: unknown) => (typeof value === "string" ? value : "");
const files = (count: number) => `${count} ${count === 1 ? "file" : "files"}`;

export function folderTools({ guarded, asker, submitted, at, appRef, hub }: Beside): ToolDefinition[] {
  return [
    {
      name: "fetch_app",
      description: `Put the source of a Workspace app in a folder of yours on this computer, to edit it with your own file tools and send it in with submit_app: the way for more than a small change. The source is in ${EDITED}/. Beside it, only to be read: the types and the Building guide, and settings with which an editor or tsc checks the source as the build does. Called again it brings the folder up to date, and never writes over a change that wasn't submitted.`,
      scope: APPS_BUILD_SCOPE,
      inputSchema: {
        type: "object",
        properties: {
          app: appRef,
          version: {
            type: "integer",
            minimum: 1,
            maximum: 2_147_483_647,
            description: "A Version's number. Left out: the newest, the only one that a change can be made on.",
          },
          set_aside: {
            type: "boolean",
            description:
              "Give the folder that is there another name, with everything in it, and make a new one. For when it holds changes that can't be submitted any more.",
          },
        },
        required: ["app"],
        additionalProperties: false,
      },
      execute: guarded(async (input, ctx) => {
        const userId = await asker(ctx);
        const app = await editableApp(ctx.db, { orgId: ctx.orgId, userId, handle: str(input.app) });
        const newest = await appVersion(ctx.db, app);
        const number = typeof input.version === "number" ? input.version : undefined;
        const version = number === undefined ? newest : await appVersion(ctx.db, app, number);
        if (number !== undefined && !version)
          throw new NotFoundError(`The app has no Version ${number}`, "workspace_app.no_version");
        const ask = await appFolder(hub, ctx, app);
        const { path, aside, edits, anew } = await fetchApp(at(ctx), app, ask, {
          version,
          setAside: input.set_aside === true,
        });
        const isOld = version?.id !== newest?.id;
        const lines = [
          version
            ? `Version ${version.number} of "${version.declaration.name}" (${app.handle}) is in ${path}`
            : `"${app.name}" (${app.handle}) has no Version yet. Its folder is ${path}`,
          `- ${EDITED}/: its source${version ? "" : ", empty so far"}. Edit it here.`,
          `- ${REFERENCE}/: the types and the Building guide (${REFERENCE}/guide/SKILL.md first). Only read, as the settings beside it: a change to them is never submitted.`,
          ...(aside ? [`The folder that was there is ${aside} now, with everything that was in it.`] : []),
          ...(edits.length > 0
            ? [
                `${files(edits.length)} of ${EDITED}/ had changes that aren't submitted, and they were left as they are.`,
              ]
            : []),
          ...(anew.length > 0
            ? [`${files(anew.length)} that are only read had been changed, and are as they were.`]
            : []),
          isOld
            ? `It is to read: Version ${newest?.number} is the newest, and no change is taken that was made from another.`
            : `Send all that belongs together in with submit_app, with app "${app.handle}".`,
        ];
        return { content: lines.join("\n"), data: { app: { id: app.id, handle: app.handle }, path } };
      }),
    },
    {
      name: "submit_app",
      description: `Build what is in the ${EDITED}/ of a Workspace app's folder that fetch_app made on this computer. It becomes the app's next Version, or nothing is kept and you get the errors to fix. A Draft's is live at once; where others use the app, its owner makes it live from your card. It is refused where the app has a later Version than the folder was made from.`,
      scope: APPS_BUILD_SCOPE,
      inputSchema: {
        type: "object",
        properties: {
          app: appRef,
          message: {
            type: "string",
            minLength: 1,
            maxLength: APP_DESCRIPTION_CHARS,
            description: "What changes for the people who use it, in one sentence and in their language",
          },
          build_only: {
            type: "boolean",
            description:
              "Keep the Version without making it live, a Draft's too, or offering it to anyone. Try it with test_app, on data of its own, and publish_app makes it live.",
          },
        },
        required: ["app", "message"],
        additionalProperties: false,
      },
      describe: (input) => ({ title: `Change the app ${str(input.app)}`, detail: str(input.message) }),
      execute: guarded(async (input, ctx) => {
        const userId = await asker(ctx);
        const app = await editableApp(ctx.db, { orgId: ctx.orgId, userId, handle: str(input.app) });
        const deps = at(ctx);
        let sent: FolderSource | null = null;
        let version: AppVersion | null = null;
        const output = await submitted(ctx, {
          ...{ app, userId },
          build: async (limits) => {
            const folder = await readFolder(deps, app, await appFolder(hub, ctx, app, limits.signal));
            if ("problems" in folder) return { ok: false, problems: folder.problems };
            sent = folder;
            const answer = await submitAppVersion(deps, {
              ...{ orgId: app.orgId, appId: app.id, base: folder.base, files: folder.files },
              message: str(input.message).trim(),
              held: input.build_only === true,
              by: { userId, agentId: ctx.agentId },
              ...limits,
            });
            if (answer.ok) version = answer.version;
            return answer;
          },
        });
        const more = await toldOfFolder({ sent, version, output });
        return { ...output, content: output.content + more };

        async function toldOfFolder(now: {
          sent: FolderSource | null;
          version: AppVersion | null;
          output: ToolOutput;
        }): Promise<string> {
          const code = now.output.data?.code;
          if (code === "workspace_app.stale_base")
            return " Your files are as you left them. fetch_app with set_aside gives the folder another name, with everything in it, and puts the newest Version in its place: make your changes again there.";
          if (!now.sent) return "";
          const { look, changes } = now.sent;
          const beside = notSubmitted(look);
          if (!now.version) return `\n\nThe files are in ${look.path}/${EDITED}, as you left them.${beside}`;
          const signals = [ctx.signal, AbortSignal.timeout(SETTLE_MS)].filter((one) => one != null);
          const kept = now.version;
          // The Version is kept whatever becomes of the folder: a computer that went away meanwhile undoes no build.
          const settled = await appFolder(hub, ctx, app, AbortSignal.any(signals))
            .then((ask) => settleFolder(deps, app, ask, { look, version: kept }))
            .then(
              () => `${look.path} is Version ${kept.number} from now on: go on in it.`,
              () => `${look.path} couldn't be brought up to it: call fetch_app before the next change.`,
            );
          return `\nSubmitted: ${submittedText(changes)}. ${settled}${beside}`;
        }
      }),
    },
  ];
}
