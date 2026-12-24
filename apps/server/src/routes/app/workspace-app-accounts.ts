import {
  ACCOUNT_BREAKS,
  type AppAccountDeps,
  type AppAccountView,
  connectAppAccount,
  disconnectAppAccount,
  listAccountItems,
  listAppAccounts,
  NotFoundError,
  TooManyError,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse } from "../../http/errors";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security } from "./context";

const Named = z.object({ id: z.string(), name: z.string() });

const Returns = z.object({ id: z.uuid(), returnUrl: z.string() });
/** Where a Sign-in client may be pasted for a sign-in. */
export const SignInPaste = z.object({ workspace: Returns, app: Returns }).openapi("WorkspaceAppSignInPaste", {
  description:
    "The id a client is saved under and the return address to give the service: for every app of the workspace, or for this one alone. Neither ever changes",
});
/** How an account signs in at its service, and with which Sign-in client. */
export const SignIn = z
  .object({
    host: z.string().openapi({ description: "Where a person signs in: what the service is called by" }),
    tokenHost: z.string().openapi({ description: "Where the client's secret goes, and nowhere else" }),
    scopes: z.array(z.string()),
    client: z
      .object({
        id: z.uuid(),
        clientId: z.string(),
        name: z.string().nullable(),
        from: z.enum(["app", "workspace", "registered"]).openapi({
          description: "Saved for this app alone, for the workspace, or registered by the app itself",
        }),
      })
      .nullable()
      .openapi({ description: "The Sign-in client it uses. `null`: none is saved yet" }),
    registers: z
      .boolean()
      .openapi({ description: "With none saved, the app asks the service for one of its own first" }),
  })
  .openapi("WorkspaceAppSignIn");

const Account = z
  .object({
    account: z.string().openapi({ description: "Its name in the app" }),
    state: z.enum(["connected", "not_connected", "needs_reconnect"]),
    approved: z.boolean().openapi({
      description: "Whether a person approved the app's use of it. Until then nobody connects it.",
    }),
    used: z.boolean().openapi({ description: "Whether the app's live Version uses it" }),
    hosts: z.array(z.string()).openapi({
      description: "The addresses its secret goes to, and no other: names, or `*.example.com` for one label",
    }),
    connectedAs: z.string().nullable().openapi({ description: "Who it is at its service, as the app's check said" }),
    connectedBy: Named.nullable(),
    connectedAt: z.string().nullable(),
    why: z.enum(ACCOUNT_BREAKS).nullable().openapi({
      description:
        "Why it needs reconnecting. `app`: its code said so, as `said`. `vault_*`: a Vault item it uses was deleted, unshared, had the app taken off its list, or is empty. `unreadable`: this server can't open what was saved. `fields`: the app asks for something else now. `sign_in`: it signs in another way now, or asks for more there. `refused`: the service didn't renew the sign-in, as `said`. `ended`: the sign-in is over and nothing renews it. `client_refused`: the service doesn't take its Sign-in client. `client_gone`: that client was removed or replaced.",
    }),
    said: z.string().nullable(),
    mayConnect: z.boolean().openapi({ description: "Whether I may connect it, or fill it in anew" }),
    mayDisconnect: z.boolean(),
    ask: Named.nullable().openapi({
      description: "Whom to ask, where I may not. `null` too where the app has no owner",
    }),
    signIn: SignIn.extend({
      paste: SignInPaste.nullable().openapi({ description: "Where I may save a client for it. `null`: I may not" }),
      manager: Named.nullable().openapi({ description: "Who saves one, where it is one person and not me" }),
    })
      .nullable()
      .openapi({ description: "Where it is connected by signing in at its service. `null`: a person fills it in" }),
    form: z
      .object({
        over: z.string().nullable().openapi({ description: "The connection it is now, for `over` as it is filled in" }),
        fields: z.array(
          z.object({
            name: z.string(),
            label: z.string().nullable(),
            kind: z.enum(["secret", "plain"]),
            readable: z.boolean().openapi({ description: "The app's code reads the value itself" }),
            takes: z
              .enum(["username", "secret"])
              .nullable()
              .openapi({ description: "What of a Vault item it can be. `null`: it is typed" }),
            kept: z
              .object({
                item: z.object({ title: z.string() }).nullable().openapi({
                  description: "The Vault item it uses, where I may know of it",
                }),
                vault: z.boolean(),
                by: Named.nullable().openapi({ description: "Who had it use that item" }),
              })
              .nullable()
              .openapi({ description: "That it holds something already, never what" }),
          }),
        ),
      })
      .nullable(),
  })
  .openapi("WorkspaceAppAccount");
const Accounts = z.object({ accounts: z.array(Account) });

const accountJson = ({ connectedAt, ...one }: AppAccountView): z.infer<typeof Account> => ({
  ...one,
  connectedAt: connectedAt?.toISOString() ?? null,
});

/** Connecting runs the app's own check, which calls the account's service. */
export const CONNECTS = { limit: 20, windowMs: 60_000 };

/** What connecting an account needs, where this server runs apps. */
export function appConnecting(deps: AppDeps): AppAccountDeps {
  const { appSandbox, appDatabases, appOutbound: outbound, appAccounts: accounts, artifacts } = deps.extras ?? {};
  const { appExecutions } = deps.extras ?? {};
  const { pubsub, keyWrapper } = deps.adapters;
  const blobs = artifacts?.blobs;
  if (!blobs || !appSandbox || !accounts)
    throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
  const executions = appExecutions?.deps;
  const webhooks = executions?.webhooks;
  const running = { blobs, appSandbox, appDatabases, executions, outbound, accounts, webhooks };
  return { db: deps.db, pubsub, keyWrapper, keyWrappers: [keyWrapper], ...running };
}

/**
 * The accounts of outside services a Workspace app uses (ADR 0408 §7): what each is and whose, connecting one and
 * disconnecting it. What a person fills in goes in and never comes back.
 */
export function workspaceAppAccountsRoutes(deps: AppDeps) {
  const app = createAppRouter(deps);
  app.use("/organizations/*", requireSession(deps.auth));
  const tags = ["Workspace apps"];
  const AppParams = OrgParams.extend({ app: z.string().max(64).openapi({ description: "Its handle or its id" }) });
  const AccountParams = AppParams.extend({ account: z.string().max(200) });
  const { pubsub, rateLimiter } = deps.adapters;
  const list = async (asking: { orgId: string; userId: string; app: string }) =>
    (await listAppAccounts(deps.db, asking, deps.config.PUBLIC_URL)).map(accountJson);

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts",
      tags,
      security,
      summary: "The accounts of outside services an app uses",
      description:
        "For whoever the app is open to and whoever looks after it: one who may not connect an account reads whom to ask.",
      request: { params: AppParams },
      responses: { 200: json(Accounts), ...errors },
    }),
    async (c) => c.json({ accounts: await list({ ...c.req.valid("param"), userId: c.get("user").id }) }, 200),
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}",
      tags,
      security,
      summary: "Connect an app's account, or fill it in anew",
      description:
        "For the app's owner and whoever manages the workspace's apps; one that is connected, for who connected it and the latter. The app's own check runs first with what was filled in: where it doesn't pass, `check` says why and nothing changes. 409 `workspace_app.account_changed` when someone else connected or disconnected it since it was read. An audit entry, without a value. 20 a minute per person.",
      request: {
        params: AccountParams,
        body: {
          content: {
            "application/json": {
              schema: z
                .object({
                  over: z.uuid().nullable().openapi({ description: "`form.over`, as it was read" }),
                  fields: z
                    .record(
                      z.string().max(200),
                      z.union([
                        z.strictObject({ value: z.string() }),
                        z.strictObject({ item: z.uuid() }),
                        z.strictObject({ keep: z.literal(true) }),
                      ]),
                    )
                    .optional()
                    .openapi({
                      description:
                        "Every field by its name: a `value`, a Vault `item` whose value the server uses each time, or `keep` for what it holds",
                    }),
                  signedIn: z.uuid().optional().openapi({
                    description: "In place of `fields`: a sign-in at the service that waits (`waits`), once more",
                  }),
                  unchecked: z.boolean().optional().openapi({ description: "Connect without the app's check" }),
                })
                .openapi("WorkspaceAppAccountConnect"),
            },
          },
          required: true,
        },
      },
      responses: {
        200: json(
          Accounts.extend({
            check: z
              .object({
                why: z.enum(["failed", "timed_out", "unavailable"]),
                said: z.string().nullable().openapi({ description: "What the app or its service answered" }),
              })
              .nullable()
              .openapi({ description: "`null`: it is connected. Else why it isn't: nothing changed" }),
          }).openapi("WorkspaceAppAccountConnected"),
        ),
        ...errors,
        429: errorResponse("Too many tries (`rate_limited`)"),
      },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      if (!(await rateLimiter.consume(`app-account:${asking.userId}`, CONNECTS)).allowed)
        throw new TooManyError("Too many tries. Wait a minute.");
      const signal = c.req.raw.signal;
      const check = await connectAppAccount(appConnecting(deps), asking, account, c.req.valid("json"), { signal });
      return c.json({ accounts: await list(asking), check }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}",
      tags,
      security,
      summary: "Disconnect an app's account",
      description:
        "For who connected it and whoever manages the workspace's apps. What was filled in is deleted at once, and a call that runs on it is cut. The app may still have it connected again. An audit entry.",
      request: { params: AccountParams },
      responses: { 200: json(Accounts), ...errors },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      await disconnectAppAccount({ db: deps.db, pubsub }, asking, account);
      return c.json({ accounts: await list(asking) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-app-account-items",
      tags,
      security,
      summary: "The Vault items I may have an app's account use",
      description:
        "My own, and the team's that are shared with me: logins and keys kept here, none of a connected password manager.",
      request: { params: OrgParams },
      responses: {
        200: json(
          z.object({
            items: z.array(
              z
                .object({
                  id: z.uuid(),
                  title: z.string(),
                  kind: z.enum(["login", "key"]),
                  personal: z.boolean(),
                  username: z.string().nullable(),
                  hasSecret: z.boolean(),
                })
                .openapi("WorkspaceAppAccountItem"),
            ),
          }),
        ),
        ...errors,
      },
    }),
    async (c) => c.json({ items: await listAccountItems(deps.db, c.req.valid("param").orgId, c.get("user").id) }, 200),
  );

  return app;
}
