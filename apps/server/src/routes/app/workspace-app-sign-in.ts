import {
  type AppSignInDeps,
  appSignInDesktopLink,
  appSignInOutcome,
  appSignInPhoneLink,
  arriveAppSignIn,
  desktopBackPage,
  finishAppSignIn,
  isAppReturn,
  isDesktopReturn,
  listSignInClients,
  NotFoundError,
  removeSignInClient,
  requireActiveMembership,
  SIGN_IN_ENDS,
  type SignInOutcome,
  saveSignInClient,
  signInOver,
  startAppSignIn,
  TooManyError,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import type { Context } from "hono";
import { sessionUser } from "../../auth";
import { errorResponse } from "../../http/errors";
import {
  type AppDeps,
  createAppRouter,
  errors,
  json,
  OrgParams,
  requireSession,
  security,
  signInPage,
} from "./context";
import { appConnecting, CONNECTS, Lends, SignInPaste } from "./workspace-app-accounts";

const Named = z.object({ id: z.string(), name: z.string() });
const NamedApp = z.object({ id: z.uuid(), handle: z.string(), name: z.string() });

const Outcome = z
  .object({
    id: z.uuid(),
    app: NamedApp,
    account: z.string(),
    ended: z.enum(SIGN_IN_ENDS).openapi({
      description:
        "`connected`: the account is. `check_*`: the app's own check didn't pass, as `said`, and nothing changed. `denied`: they or the service said no there. `wrong_service`: another issuer answered (RFC 9207). `refused`, `client_refused`: the service took neither what they brought back nor the Sign-in client, as `said`. `changed`: someone else was first, or the app asks for something else now. `not_allowed`: I may not connect it any more.",
    }),
    said: z.string().nullable().openapi({ description: "What the service, or the app's check, said" }),
    waits: z.boolean().openapi({
      description: "It can be tried once more, or kept without the check: `signedIn` of connecting the account",
    }),
    returnTo: z.string().openapi({ description: "The page it was started on" }),
  })
  .openapi("WorkspaceAppSignInOutcome");
const outcomeJson = (one: SignInOutcome): z.infer<typeof Outcome> => one;

const Client = z
  .object({
    id: z.uuid(),
    host: z.string().openapi({ description: "Where people sign in: what the service is called by" }),
    tokenHost: z.string().openapi({ description: "Where its secret goes, and nowhere else" }),
    clientId: z.string(),
    name: z.string().nullable().openapi({ description: "What the service calls it, where the app registered it" }),
    hasSecret: z.boolean(),
    registered: z.boolean().openapi({ description: "The app registered it by itself: it can be removed, not changed" }),
    app: NamedApp.nullable().openapi({ description: "The one app it is for. `null`: every app of the workspace" }),
    returnUrl: z.string(),
    savedBy: Named.nullable(),
    savedAt: z.string(),
    apps: z.array(NamedApp).openapi({ description: "The apps that sign in with it" }),
    accounts: z.number().int().openapi({ description: "The accounts that stop working with it" }),
    accountsOf: z.array(NamedApp).openapi({ description: "The apps those are of" }),
    scopes: z.array(z.string()).openapi({ description: "What the workspace's apps ask there" }),
  })
  .openapi("WorkspaceAppSignInClient");
const Clients = z
  .object({
    clients: z.array(Client),
    wanted: z
      .array(
        z.object({
          host: z.string(),
          tokenHost: z.string(),
          app: NamedApp,
          account: z.string(),
          scopes: z.array(z.string()),
          registers: z.boolean().openapi({ description: "The app asks the service for one of its own first" }),
          paste: SignInPaste,
        }),
      )
      .openapi({ description: "The services an app was approved to sign in at, with no client saved for them" }),
  })
  .openapi("WorkspaceAppSignInClients");

/**
 * Signing in at an outside service for a Workspace app's account (ADR 0408 §6), and the Sign-in clients whoever manages the
 * workspace's apps keeps for it. A client's secret goes in and never comes back.
 */
export function workspaceAppSignInRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const { pubsub, rateLimiter, keyWrapper } = deps.adapters;
  const publicUrl = deps.config.PUBLIC_URL;
  const signingIn = (): AppSignInDeps => {
    const wire = deps.extras?.appSignInWire;
    if (!wire) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
    return { ...appConnecting(deps), rateLimiter, publicUrl, wire };
  };
  const limited = async (userId: string) => {
    if (!(await rateLimiter.consume(`app-account:${userId}`, CONNECTS)).allowed)
      throw new TooManyError("Too many tries. Wait a minute.");
  };

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/sign-in",
      tags,
      security,
      summary: "Sign in at an account's service",
      description:
        "The address at the service to send the person to, for the app's owner and whoever manages the workspace's apps. It uses the Sign-in client saved for the app alone, then the workspace's, then one the app registers at the service itself. 409 `workspace_app.no_sign_in_client` where there is none, with `host` and what the service `said`: whoever manages the workspace's apps saves one. 429 `workspace_app.sign_in_wait` (`seconds`) where the service asks to wait. They come back within ten minutes, to `returnTo` with `app_sign_in`, the id of how it ended.",
      request: {
        params: OrgParams.extend({ app: z.string().max(64), account: z.string().max(200) }),
        body: {
          content: {
            "application/json": {
              schema: z
                .object({
                  over: z.uuid().nullable().openapi({ description: "`form.over`, as it was read" }),
                  returnTo: z.string().max(2000).optional().openapi({
                    description: "A path on our site, or an app's own marker (`app:connectors`, `desktop:` and a path)",
                  }),
                  lends: Lends.optional().openapi({ description: "Of my own account (`own`): how I lend it" }),
                })
                .openapi("WorkspaceAppSignInStart"),
            },
          },
          required: true,
        },
      },
      responses: {
        200: json(z.object({ url: z.string() })),
        ...errors,
        429: errorResponse(
          "Too many tries (`rate_limited`), or the service asks to wait (`workspace_app.sign_in_wait`)",
        ),
      },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const userId = c.get("user").id;
      await limited(userId);
      return c.json(await startAppSignIn(signingIn(), { ...at, userId }, account, c.req.valid("json")), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/workspace-app-sign-in/{client}",
      tags,
      security,
      summary: "A Sign-in client's return address (browser navigation)",
      description:
        "Each client has its own. What comes back for another client, late or a second time gives nothing. It goes on to the page the sign-in was started on, with `app_sign_in`: the id of how it ended, or `over` where nothing waited. Started in the phone's or the desktop app: to the app's link, which finishes with the app's own session.",
      request: {
        params: z.object({ client: z.uuid() }),
        query: z.object({
          state: z.string().max(200).optional(),
          code: z.string().max(4000).optional(),
          error: z.string().max(200).optional(),
          error_description: z.string().max(2000).optional(),
          iss: z.string().max(2000).optional(),
        }),
      },
      responses: { 302: { description: "Back to the app" }, ...errors },
    }),
    async (c) => {
      const back = c.req.valid("query");
      const base = publicUrl.replace(/\/$/, "");
      const over = (at = "/", id = "over") =>
        c.redirect(`${base}${at}${at.includes("?") ? "&" : "?"}app_sign_in=${id}`, 302);
      const { extras } = deps;
      if (!extras?.appSignInWire) return over();
      const arrived = await arriveAppSignIn({ db: deps.db }, c.req.valid("param").client, back);
      if (!arrived) return over();
      const { id, orgId, returnTo } = arrived;
      const brings = arrived.brings && back.state && back.code ? { state: back.state, code: back.code } : null;
      if (isAppReturn(returnTo)) return c.redirect(appSignInPhoneLink({ org: orgId, id, brings }), 302);
      if (isDesktopReturn(returnTo))
        return c.redirect(desktopBackPage(base, appSignInDesktopLink({ org: orgId, id, brings })), 302);
      if (!brings) return over(returnTo, id);
      const user = c.get("user") ?? (await sessionUser(deps.auth, c.req.raw.headers));
      // No session in this browser: the sign-in page first, and the return finishes once signed in.
      if (!user) return c.redirect(signInPage(c.req.url), 302);
      const outcome = await finishAppSignIn(signingIn(), { userId: user.id }, brings, {
        signal: c.req.raw.signal,
      }).catch((error: unknown) => {
        deps.log?.error("an app's sign-in failed", { error });
        return null;
      });
      return over(returnTo, outcome?.id ?? "over");
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-app-sign-ins/complete",
      tags,
      security,
      summary: "Finish a sign-in that came back to the phone's or the desktop app",
      description:
        "What the return address handed to the app, sent with the app's own session. It is taken once, for whoever started it: 409 `workspace_app.sign_in_over` for anything else.",
      request: {
        params: OrgParams,
        body: {
          content: {
            "application/json": {
              schema: z
                .object({ state: z.string().min(1).max(200), code: z.string().min(1).max(4000) })
                .openapi("WorkspaceAppSignInBack"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(Outcome), ...errors },
    }),
    async (c) => {
      const { orgId } = c.req.valid("param");
      const userId = c.get("user").id;
      await limited(userId);
      await requireActiveMembership(deps.db, userId, orgId);
      const signal = c.req.raw.signal;
      const outcome = await finishAppSignIn(signingIn(), { orgId, userId }, c.req.valid("json"), { signal });
      if (!outcome) throw signInOver();
      return c.json(outcomeJson(outcome), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-sign-ins/{id}",
      tags,
      security,
      summary: "How a sign-in of mine ended",
      description:
        "For ten minutes after it was started. 404 `workspace_app.sign_in_over` later, and for anyone else's.",
      request: { params: OrgParams.extend({ id: z.uuid() }) },
      responses: { 200: json(Outcome), ...errors },
    }),
    async (c) => {
      const asked = { ...c.req.valid("param"), userId: c.get("user").id };
      await requireActiveMembership(deps.db, asked.userId, asked.orgId);
      const outcome = await appSignInOutcome(deps, asked);
      if (!outcome) throw new NotFoundError("This sign-in is over. Sign in again.", "workspace_app.sign_in_over");
      return c.json(outcomeJson(outcome), 200);
    },
  );

  const list = async (c: Context, orgId: string) => {
    const { clients, wanted } = await listSignInClients(
      { db: deps.db, publicUrl },
      { orgId, userId: c.get("user").id },
    );
    return { clients: clients.map((one) => ({ ...one, savedAt: one.savedAt.toISOString() })), wanted };
  };
  const ClientParams = OrgParams.extend({ id: z.uuid() });
  const inUse =
    "409 `workspace_app.sign_in_client_in_use` (`accounts`, `apps`, `host`) unless `accounts` is how many accounts stop with it by now: they need reconnecting at once.";

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-sign-in-clients",
      tags,
      security,
      summary: "The workspace's Sign-in clients",
      description:
        "What outside services know the workspace by when someone signs in there for a Workspace app. For whoever manages the workspace's apps. Never a secret.",
      request: { params: OrgParams },
      responses: { 200: json(Clients), ...errors },
    }),
    async (c) => c.json(await list(c, c.req.valid("param").orgId), 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-app-sign-in-clients/{id}",
      tags,
      security,
      summary: "Save a Sign-in client, or change it",
      description: `For whoever manages the workspace's apps. A new one takes its id from \`paste\`, for every app of the workspace or for one alone, and names in \`of\` the app and the account it is for. The same client id with another secret keeps every account working. Another client id: ${inUse} An audit entry, without the secret.`,
      request: {
        params: ClientParams,
        body: {
          content: {
            "application/json": {
              schema: z
                .object({
                  clientId: z.string().max(1000),
                  secret: z.string().max(4000).nullable().optional().openapi({
                    description: "Left out: the one that is saved stays, with the same client id. `null`: it has none",
                  }),
                  of: z.object({ app: z.string().max(64), account: z.string().max(200) }).optional(),
                  accounts: z.number().int().min(0).optional(),
                })
                .openapi("WorkspaceAppSignInClientGiven"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(Clients), ...errors },
    }),
    async (c) => {
      const at = { ...c.req.valid("param"), userId: c.get("user").id };
      await saveSignInClient({ db: deps.db, pubsub, keyWrapper }, at, c.req.valid("json"));
      return c.json(await list(c, at.orgId), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/workspace-app-sign-in-clients/{id}",
      tags,
      security,
      summary: "Remove a Sign-in client",
      description: `For whoever manages the workspace's apps. ${inUse} Nothing is called at the service, where the client and what was granted to it stay until someone removes them. An audit entry.`,
      request: { params: ClientParams, query: z.object({ accounts: z.coerce.number().int().min(0).default(0) }) },
      responses: { 200: json(Clients), ...errors },
    }),
    async (c) => {
      const at = { ...c.req.valid("param"), userId: c.get("user").id };
      await removeSignInClient({ db: deps.db, pubsub }, at, c.req.valid("query"));
      return c.json(await list(c, at.orgId), 200);
    },
  );

  return app;
}
