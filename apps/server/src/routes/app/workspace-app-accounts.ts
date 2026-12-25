import {
  APP_ACCOUNT_KEY_CHARS,
  APP_ACCOUNTS,
  APP_CERTIFICATE_BYTES,
  APP_HOSTS,
} from "@agenteschat/adapters/app-guards";
import {
  ACCOUNT_BREAKS,
  ACCOUNT_CHANGE_ACTS,
  type AccountOfKey,
  type AppAccountDeps,
  type AppAccountView,
  answerLending,
  appAccountOfKey,
  connectAppAccount,
  disconnectAppAccount,
  type LentApp,
  lendOwnAccount,
  listAccountItems,
  listAccountKeys,
  listAppAccounts,
  listLentApps,
  NotFoundError,
  TooManyError,
  takeBackOwnAccount,
  trackAppUsed,
} from "@agenteschat/engine";
import { createRoute, z } from "@hono/zod-openapi";
import { errorResponse } from "../../http/errors";
import { type AppDeps, createAppRouter, errors, json, OrgParams, requireSession, security, surfaceOf } from "./context";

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

/** How a person lends their own account (ADR 0408 §7). */
export const Lends = z
  .strictObject({
    away: z.boolean().openapi({
      description: "`false`: while I use the app. `true`: also when I'm away, in work of the app nobody is behind",
    }),
    hosts: z.array(z.string().max(300)).max(APP_HOSTS).openapi({
      description: "The addresses I saw it goes to (`hosts`). It goes to no other until I agree to it",
    }),
  })
  .openapi("WorkspaceAppAccountLends");

/** What may be read of a certificate that was given: its key stays with the server (ADR 0408 §5). */
const Certificate = z
  .object({
    subject: z.string().openapi({ description: "Whom it names" }),
    issuer: z.string(),
    taxId: z.string().nullable().openapi({ description: "The holder's CNPJ or CPF, of a Brazilian one" }),
    from: z.string(),
    to: z.string().openapi({ description: "Its last day. Past it the account needs reconnecting" }),
    fingerprint: z.string().openapi({ description: "SHA-256" }),
  })
  .openapi("WorkspaceAppCertificate");
/** Its bytes as they come from the file, in base64. A little over the limit is told apart from what is none at all. */
const CertificateFile = z
  .base64()
  .max(2 * APP_CERTIFICATE_BYTES)
  .transform((text): Uint8Array => Buffer.from(text, "base64"));

const Account = z
  .object({
    account: z.string().openapi({ description: "Its name in the app" }),
    own: z
      .object({
        away: z.boolean().openapi({ description: "I lend it also when I'm away" }),
        newHosts: z.array(z.string()).openapi({
          description: "Addresses the app would send it to that I haven't agreed to: until then it goes to the others",
        }),
        takenBackAt: z
          .string()
          .nullable()
          .openapi({ description: "When I last took it back, and didn't lend it since" }),
      })
      .nullable()
      .openapi({
        description:
          "Each person connects their own, and all of this is mine: whose the others are is said to nobody. `null`: the workspace shares it",
      }),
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
        "Why it needs reconnecting. `app`: its code said so, as `said`. `vault_*`: a Vault item it uses was deleted, unshared, had the app taken off its list, or is empty. `unreadable`: this server can't open what was saved. `expired`: its certificate is past its last day. `fields`: the app asks for something else now. `sign_in`: it signs in another way now, or asks for more there. `refused`: the service didn't renew the sign-in, as `said`. `ended`: the sign-in is over and nothing renews it. `client_refused`: the service doesn't take its Sign-in client. `client_gone`: that client was removed or replaced. `unpaired`: I let the app hold one of mine, and haven't signed in on its page yet.",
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
    held: z
      .object({
        at: z.string().nullable().openapi({ description: "The page of the app where a person signs in to it" }),
      })
      .nullable()
      .openapi({
        description:
          "The app's own code signs in, on a page of the app, and keeps and reads the sign-in. `null`: the platform keeps it from the code",
      }),
    many: z
      .object({
        total: z.number().int(),
        broken: z.number().int(),
        columns: z.array(z.string()).nullable().openapi({
          description:
            "The first line of the CSV file that adds several at once (`…/several`). `null`: I may not, or nobody fills them in",
        }),
      })
      .nullable()
      .openapi({
        description:
          "A collection, which `…/keys` lists: how many there are, and how many need reconnecting. `null`: it is one account",
      }),
    form: z
      .object({
        over: z.string().nullable().openapi({
          description:
            "The connection it is now, for `over` as it is filled in. Of a collection `null`: it is for one more of it",
        }),
        fields: z.array(
          z.object({
            name: z.string(),
            label: z.string().nullable(),
            kind: z
              .enum(["secret", "plain", "certificate"])
              .openapi({ description: "`certificate`: a file with its password, given together" }),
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
                certificate: Certificate.nullable().openapi({ description: "Of a certificate, what is no secret" }),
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

const Keyed = z
  .object({
    key: z.string().openapi({ description: "The app's own name for it" }),
    ...Account.pick({
      connectedAs: true,
      connectedBy: true,
      connectedAt: true,
      why: true,
      said: true,
      mayConnect: true,
      mayDisconnect: true,
    }).shape,
  })
  .openapi("WorkspaceAppAccountOfKey");
const keyJson = <T extends AccountOfKey>({ connectedAt, ...one }: T) => ({
  ...one,
  connectedAt: connectedAt?.toISOString() ?? null,
});
const AKey = z.string().min(1).max(APP_ACCOUNT_KEY_CHARS);

const accountJson = ({ connectedAt, own, ...one }: AppAccountView): z.infer<typeof Account> => ({
  ...one,
  own: own && { ...own, takenBackAt: own.takenBackAt?.toISOString() ?? null },
  connectedAt: connectedAt?.toISOString() ?? null,
});

const Lent = z
  .object({
    app: z.object({ id: z.uuid(), handle: z.string(), name: z.string() }),
    archived: z.boolean(),
    closed: z.boolean().openapi({ description: "It isn't open to me any more" }),
    muted: z.boolean(),
    accounts: z
      .array(z.object({ account: z.string(), away: z.boolean(), needsReconnect: z.boolean() }))
      .openapi({ description: "My own accounts I lend it" }),
    view: z
      .object({ away: z.boolean() })
      .nullable()
      .openapi({ description: "Where it reads what I can see of the workspace in my name" }),
  })
  .openapi("WorkspaceAppLent");
const lentJson = (one: LentApp): z.infer<typeof Lent> => one;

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
  const { webhooks, places, speech } = executions ?? {};
  const running = { blobs, appSandbox, appDatabases, executions, outbound, accounts, places, speech, webhooks };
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
        "For the app's owner and whoever manages the workspace's apps; one that is connected, for who connected it and the latter; my own (`own`), for me alone. The app's own check runs first with what was filled in: where it doesn't pass, `check` says why and nothing changes. 409 `workspace_app.account_changed` when someone else connected or disconnected it since it was read, and `workspace_app.account_key_taken` for one more of a collection under a key it has. An audit entry, without a value. 20 a minute per person.",
      request: {
        params: AccountParams,
        body: {
          content: {
            "application/json": {
              schema: z
                .object({
                  key: z.string().max(1000).optional().openapi({
                    description: "Which of a collection, and there always: the app's own name for the account",
                  }),
                  over: z.uuid().nullable().openapi({ description: "`form.over`, as it was read" }),
                  fields: z
                    .record(
                      z.string().max(200),
                      z.union([
                        z.strictObject({ value: z.string() }),
                        z.strictObject({ item: z.uuid() }),
                        z.strictObject({
                          file: CertificateFile.openapi({
                            type: "string",
                            format: "byte",
                            description: "A certificate file (`.pfx`, `.p12`), in base64",
                          }),
                          password: z.string().max(1000).openapi({ description: "The file's. Empty: it has none" }),
                        }),
                        z.strictObject({ keep: z.literal(true) }),
                      ]),
                    )
                    .optional()
                    .openapi({
                      description:
                        "Every field by its name: a `value`, a Vault `item` whose value the server uses each time, a certificate's `file` with its `password`, neither of which is kept, or `keep` for what it holds",
                    }),
                  signedIn: z.uuid().optional().openapi({
                    description: "In place of `fields`: a sign-in at the service that waits (`waits`), once more",
                  }),
                  lends: Lends.optional().openapi({
                    description:
                      "Of my own account (`own`), and of it alone: how I lend it. With `signedIn` it is as I said when I left for the service",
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
        "For who connected it and whoever manages the workspace's apps. What was filled in is deleted at once, and a call that runs on it is cut. An app that holds the sign-in itself is told, and logs out of the service. The app may still have it connected again. An audit entry.",
      request: {
        params: AccountParams,
        query: z.object({
          key: AKey.optional().openapi({ description: "Which of a collection, and there always" }),
        }),
      },
      responses: { 200: json(Accounts), ...errors },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      await disconnectAppAccount({ db: deps.db, pubsub }, asking, account, c.req.valid("query").key);
      return c.json({ accounts: await list(asking) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/keys",
      tags,
      security,
      summary: "The accounts of a collection an app keeps",
      description:
        "The ones that need reconnecting first. All of them for whoever looks after the app, and to anyone else it is open to those they connected.",
      request: {
        params: AccountParams,
        query: z.object({
          search: z
            .string()
            .max(200)
            .optional()
            .openapi({ description: "Part of a key, or of whom it is connected as" }),
          after: z.string().max(1000).optional().openapi({ description: "`next` of the page before" }),
        }),
      },
      responses: {
        200: json(z.object({ keys: z.array(Keyed), next: z.string().nullable() }).openapi("WorkspaceAppAccountKeys")),
        ...errors,
      },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      const { keys, next } = await listAccountKeys(deps.db, asking, account, c.req.valid("query"));
      return c.json({ keys: keys.map(keyJson), next }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/key",
      tags,
      security,
      summary: "One account of a collection, to fill it in anew",
      description: "For whoever looks after the app and who connected it. What it holds is told, never the values.",
      request: { params: AccountParams, query: z.object({ key: AKey }) },
      responses: {
        200: json(Keyed.extend({ form: Account.shape.form }).openapi("WorkspaceAppAccountOfKeyForm")),
        ...errors,
      },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      return c.json(keyJson(await appAccountOfKey(deps.db, asking, account, c.req.valid("query").key)), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/changes",
      tags,
      security,
      summary: "Decide on what became of an account and its app never took",
      description:
        "For the app's owner and whoever manages the workspace's apps. Its code is told of each change, an account disconnected among them, and may log out of the service then. `retry` tells it again of all it kept failing on; `discard` lets go of them, and a sign-in may stay listed at the service. An audit entry.",
      request: {
        params: AccountParams,
        body: {
          content: { "application/json": { schema: z.object({ act: z.enum(ACCOUNT_CHANGE_ACTS) }) } },
          required: true,
        },
      },
      responses: {
        200: json(z.object({ count: z.number().int().openapi({ description: "How many there were" }) })),
        ...errors,
      },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const changes = deps.extras?.appAccountChanges;
      if (!changes) throw new NotFoundError("Workspace apps are off on this server", "workspace_app.off");
      const asking = { ...at, userId: c.get("user").id };
      return c.json(await changes.decide(asking, { account, act: c.req.valid("json").act }), 200);
    },
  );

  app.openapi(
    createRoute({
      method: "put",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/own",
      tags,
      security,
      summary: "Lend an app my own account otherwise",
      description:
        "At another level, or to the addresses it goes to by now. Nothing is filled in anew. 409 `workspace_app.account_changed` when it was connected again or taken back since it was read. An audit entry.",
      request: {
        params: AccountParams,
        body: {
          content: {
            "application/json": {
              schema: Lends.extend({
                over: z.uuid().openapi({ description: "`form.over`, as it was read" }),
              }).openapi("WorkspaceAppAccountLend"),
            },
          },
          required: true,
        },
      },
      responses: { 200: json(Accounts), ...errors },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      await lendOwnAccount({ db: deps.db, pubsub }, asking, account, c.req.valid("json"));
      return c.json({ accounts: await list(asking) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "delete",
      path: "/organizations/{orgId}/workspace-apps/{app}/accounts/{account}/own",
      tags,
      security,
      summary: "Take my own account back from an app",
      description:
        "What it held is deleted at once, and a call that runs on it is cut. What the app copied elsewhere stays there. An audit entry.",
      request: { params: AccountParams },
      responses: { 200: json(Accounts), ...errors },
    }),
    async (c) => {
      const { account, ...at } = c.req.valid("param");
      const asking = { ...at, userId: c.get("user").id };
      await takeBackOwnAccount({ db: deps.db, pubsub }, asking, account);
      return c.json({ accounts: await list(asking) }, 200);
    },
  );

  app.openapi(
    createRoute({
      method: "post",
      path: "/organizations/{orgId}/workspace-apps/{app}/lending/answered",
      tags,
      security,
      summary: "Say that I answered what an app asks of me before its page",
      description:
        "Whatever I lent it or didn't: its card doesn't come back by itself, and a strip over the page leads to it.",
      request: {
        params: AppParams,
        body: {
          content: {
            "application/json": {
              schema: z.object({
                accounts: z.array(z.string().max(200)).max(APP_ACCOUNTS),
                view: z.boolean().default(false).openapi({ description: "It asked for what I can see too" }),
              }),
            },
          },
          required: true,
        },
      },
      responses: { 204: { description: "Noted" }, ...errors },
    }),
    async (c) => {
      const userId = c.get("user").id;
      const its = await answerLending(
        { db: deps.db, pubsub },
        { ...c.req.valid("param"), userId },
        c.req.valid("json"),
      );
      // Its page is what they see next.
      trackAppUsed(deps.db, its, userId, surfaceOf(c.req.raw.headers));
      return c.body(null, 204);
    },
  );

  app.openapi(
    createRoute({
      method: "get",
      path: "/organizations/{orgId}/me/workspace-apps",
      tags,
      security,
      summary: "What each Workspace app holds of mine",
      description:
        "Every app that is open to me, with what I lend it of mine and whether I muted it. One that is Archived or closed to me is here while it holds something of mine, or for what it read in my name.",
      request: { params: OrgParams },
      responses: { 200: json(z.object({ apps: z.array(Lent) })), ...errors },
    }),
    async (c) => {
      const asking = { orgId: c.req.valid("param").orgId, userId: c.get("user").id };
      return c.json({ apps: (await listLentApps(deps.db, asking)).map(lentJson) }, 200);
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
