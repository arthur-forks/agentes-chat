import { sql } from "drizzle-orm";
import { boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { users } from "./auth";
import { organizations } from "./tenancy";
import { workspaceAppAccounts, workspaceApps } from "./workspace-apps";

/** How a person signs in at an outside service, as an app's source names it (ADR 0408 §6). */
export interface AppSignIn {
  authorizationUrl: string;
  tokenUrl: string;
  scopes: string[];
  discoveryUrl?: string;
}

/**
 * A Sign-in client (ADR 0408 §6): what an outside service knows a workspace by when somebody signs in there for a Workspace
 * app. Pasted by whoever manages the workspace's apps, or registered by an app at the service itself.
 */
export const workspaceAppSignInClients = pgTable(
  "workspace_app_sign_in_clients",
  {
    /** In its return address, which never changes: a pasted client's is worked out from what it is for (`sign-in/service.ts`). */
    id: uuid().primaryKey(),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The one app that uses it. Null: every app of the workspace that signs in at the service. */
    appId: uuid().references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** Without what an app asks for in its query. */
    authorizationUrl: text().notNull(),
    /** Exactly as the source names it: the one address its secret goes to. */
    tokenUrl: text().notNull(),
    /** Whom a sign-in that names a discovery address asks. Null: it names none. */
    issuer: text(),
    /** Where the app registered it. Null: a person pasted it. */
    registrationUrl: text(),
    /** The return address it was registered with. */
    registeredReturnUrl: text(),
    /** Null: it is being registered. */
    clientId: text(),
    /** What the service calls it, as it answered. */
    name: text(),
    secretCiphertext: text(),
    wrappedDataKey: text(),
    kekId: text(),
    secretExpiresAt: timestamp({ withTimezone: true }),
    /** How it shows itself at the token address. Null: not known until the service took it once. */
    tokenAuthMethod: text(),
    savedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    savedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** One that registered itself and takes no new sign-in: the service forgot it, or another took its place. */
    retiredAt: timestamp({ withTimezone: true }),
    /** Whoever registers it now holds it until then. */
    registeringUntil: timestamp({ withTimezone: true }),
  },
  (t) => [
    index().on(t.orgId),
    index().on(t.appId),
    // Two people who sign in first at once register one.
    uniqueIndex("workspace_app_sign_in_clients_registered")
      .on(t.appId, t.authorizationUrl, t.tokenUrl, t.issuer)
      .where(sql`${t.registrationUrl} is not null and ${t.retiredAt} is null`),
  ],
);

/**
 * What an account that signs in at its service holds beside its token, which is a field as any other
 * (`workspace_app_account_fields`): what renews it, and how it was asked for.
 */
export const workspaceAppAccountSignIns = pgTable(
  "workspace_app_account_sign_ins",
  {
    accountId: uuid()
      .primaryKey()
      .references(() => workspaceAppAccounts.id, { onDelete: "cascade" }),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    /** The Sign-in client it was signed in with. Null: it is gone. */
    clientId: uuid().references(() => workspaceAppSignInClients.id, { onDelete: "set null" }),
    /** As the Version that asked for it named it. */
    signIn: jsonb().$type<AppSignIn>().notNull(),
    /** What renews its token. Null: the service gave nothing that does. */
    refreshCiphertext: text(),
    wrappedDataKey: text(),
    kekId: text(),
    /** When its token ends. Null: the service didn't say. */
    expiresAt: timestamp({ withTimezone: true }),
    /** Whoever renews it now holds it until then. */
    renewingUntil: timestamp({ withTimezone: true }),
  },
  (t) => [index().on(t.orgId), index().on(t.clientId)],
);

/**
 * A sign-in somebody started at a service, for ten minutes: whose, for which account and with which client. Its `state` is
 * taken once. Where the app's check didn't pass, what the service gave waits here for that person to try again.
 */
export const workspaceAppSignInStates = pgTable(
  "workspace_app_sign_in_states",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid()
      .notNull()
      .references(() => organizations.id, { onDelete: "cascade" }),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    account: text().notNull(),
    userId: text()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    /** One that is replaced or removed takes its sign-ins with it. */
    clientId: uuid()
      .notNull()
      .references(() => workspaceAppSignInClients.id, { onDelete: "cascade" }),
    /** The connection the person saw as they started. */
    over: uuid(),
    /** Of their own account: how they lend it. Null: the workspace shares it. */
    lends: jsonb().$type<{ away: boolean; hosts: string[] }>(),
    signIn: jsonb().$type<AppSignIn>().notNull(),
    /** The hash of `state`, which only the service and the person's browser hold. */
    stateHash: text().notNull().unique(),
    /** PKCE's verifier, sealed. */
    verifierCiphertext: text().notNull(),
    verifierDataKey: text().notNull(),
    verifierKekId: text().notNull(),
    /** Who has to say they answer (RFC 9207). Null: the sign-in names no discovery address. */
    issuer: text(),
    issuerRequired: boolean().notNull().default(false),
    /** Exactly as the service was given it. */
    returnUrl: text().notNull(),
    /** Where the person goes on: a path on our site, or an app's marker (`connectors/oauth-return.ts`). */
    returnTo: text().notNull(),
    /** It came back at its client's return address. */
    arrivedAt: timestamp({ withTimezone: true }),
    /** Its code was taken. */
    takenAt: timestamp({ withTimezone: true }),
    /** How it ended, as a word of `SIGN_IN_ENDS`, and what the service or the app's check said. */
    ended: text(),
    said: text(),
    /** What the service gave, sealed, while the person has yet to say what becomes of it. */
    tokensCiphertext: text(),
    tokensDataKey: text(),
    tokensKekId: text(),
    expiresAt: timestamp({ withTimezone: true }).notNull(),
  },
  (t) => [index().on(t.orgId), index().on(t.expiresAt), index().on(t.appId, t.userId)],
);
