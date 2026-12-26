/**
 * "Ask the builder to fix it" (ADR 0412 §13): one press on a page that failed, on a Halted
 * execution, or on the notice of a rebuild that couldn't be made, posts in the App
 * conversation as the person who pressed. The press is their request, so they are behind what the agent does; the words
 * are ours and the errors the app's, so nothing in it is theirs to teach by (`ownTyped`, ADR 0250), and the errors are
 * told as outside text.
 */
import { APP_FIX_ERROR_CHARS, APP_FIX_ERRORS, APP_PAGE_ERRORS, type PubSub } from "@agenteschat/adapters";
import type { Database } from "@agenteschat/db";
import { ConflictError } from "../../errors";
import type { Judge } from "../../judge";
import { type MessageView, postPersonMessage } from "../../messages";
import { bodyCode } from "../../run-tools";
import { appExecution } from "../activity/execution";
import type { AppActivityDeps } from "../activity/read";
import { type InSourceDeps, inSourceOf } from "../in-source";
import { type AppPageAsking, appPageErrors } from "../page";
import { appArchived } from "../requests";
import { appRebuild } from "../upgrades/outcome";
import { openAppConversation, talkingOf } from "./index";
import type { AppFixMeta, AppRefInput } from "./ref";

export interface AppFixDeps extends InSourceDeps, AppActivityDeps {
  db: Database;
  pubsub: PubSub;
  judge?: Judge;
}

/** What failed: the app's page, as the person had it open, one Halted execution, or the platform's rebuild of the app. */
export type AppFixAsk = { clientId?: string } & (
  | { page: Pick<AppRefInput, "route" | "version" | "test"> }
  | { execution: string }
  | { rebuild: true }
);

export async function askBuilderToFix(
  deps: AppFixDeps,
  asking: Pick<AppPageAsking, "orgId" | "userId" | "app">,
  ask: AppFixAsk,
): Promise<MessageView> {
  const { db } = deps;
  const { orgId, userId } = asking;
  const app = await talkingOf(db, asking);
  if (app.isArchived) throw appArchived();
  const { said, meta, appRef } =
    "page" in ask
      ? await ofPage(deps, app, ask.page)
      : "rebuild" in ask
        ? await ofRebuild(deps, app)
        : await ofHalted(deps, asking, ask);
  const { conversation, builder } = await openAppConversation(db, asking);
  if (!conversation || !builder)
    throw new ConflictError("No agent builds this app now", "workspace_app.no_builder", { app: app.name });
  return postPersonMessage(deps, userId, orgId, conversation.channelId, {
    body: said.body,
    threadId: conversation.rootId,
    clientId: ask.clientId,
    origin: "system",
    appRef,
    meta: { ...said.code, appFix: meta },
  });
}

type Asked = { said: { body: string; code: ReturnType<typeof bodyCode> }; meta: AppFixMeta; appRef?: AppRefInput };

async function ofPage(
  deps: AppFixDeps,
  app: { id: string; orgId: string },
  { route, version, test }: Pick<AppRefInput, "route" | "version" | "test">,
): Promise<Asked> {
  const all = await appPageErrors(deps.db, app, APP_PAGE_ERRORS);
  const ofVersion = all.filter((one) => !version || one.version === version);
  // What broke where they are says more than what broke last anywhere.
  const here = ofVersion.filter((one) => one.route === route);
  const its = await inSourceOf(deps, app.orgId, (here.length > 0 ? here : ofVersion).slice(0, APP_FIX_ERRORS));
  return {
    said: {
      body: version
        ? `The app's page failed on Version ${version}. Find out why and fix it.`
        : "The app's page failed. Find out why and fix it.",
      code: version ? bodyCode("app_fix_page", { version: String(version) }) : bodyCode("app_fix_page_any"),
    },
    meta: { errors: its.map(({ message, stack }) => errorOf(message, stack)) },
    appRef: { route, version, test },
  };
}

async function ofHalted(
  deps: AppFixDeps,
  asking: Pick<AppPageAsking, "orgId" | "userId" | "app">,
  { execution: id }: { execution: string },
): Promise<Asked> {
  const execution = await appExecution(deps, asking, id);
  if (!execution.halted)
    throw new ConflictError("This execution isn't Halted any more", "workspace_app.execution_not_halted");
  const { failure, step } = execution.halted;
  const error = failure?.error ? (await inSourceOf(deps, asking.orgId, [{ ...failure.error }]))[0] : null;
  const words = [step ? `Step: ${step}` : "", error ? `${error.code}: ${error.message ?? ""}` : (failure?.cause ?? "")];
  return {
    said: {
      body: `An execution of ${execution.function} halted. Find out why and fix it.`,
      code: bodyCode("app_fix_halted", { function: execution.function }),
    },
    meta: { execution: execution.id, errors: [errorOf(words.filter(Boolean).join("\n"), null)] },
  };
}

async function ofRebuild(deps: AppFixDeps, app: { id: string; orgId: string }): Promise<Asked> {
  const rebuild = await appRebuild(deps.db, app);
  if (!rebuild || rebuild.made !== null)
    throw new ConflictError("Nothing is wrong with this app's rebuild any more", "workspace_app.no_failed_rebuild");
  const version = String(rebuild.version);
  return {
    said: {
      body: `Version ${version} no longer builds with the newest App kit. Find out why and fix it.`,
      code: bodyCode("app_fix_rebuild", { version }),
    },
    meta: {
      rebuild: true,
      errors: rebuild.problems
        .slice(0, APP_FIX_ERRORS)
        .map(({ file, line, text }) => errorOf(file ? `${file}${line ? `, line ${line}` : ""}: ${text}` : text, null)),
    },
  };
}

/** A browser that puts the message in the stack too says it once. */
const errorOf = (message: string, stack: string | null) => ({
  text: (stack?.includes(message) ? stack : [message, stack].filter(Boolean).join("\n")).slice(0, APP_FIX_ERROR_CHARS),
});
