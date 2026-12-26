import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { users } from "./auth";
import { channels } from "./chat";
import { machines } from "./machines";
import { organizationMembers, organizations } from "./tenancy";
import { workspaceAppExecutions } from "./workspace-app-executions";
import { workspaceApps } from "./workspace-apps";

/**
 * The computer whose browser a Need of an app stands for here (ADR 0411 §2), and the sites it may open there: whoever
 * manages the workspace's apps chose it. Every Need of one app is on the same computer.
 */
export const workspaceAppBrowsers = pgTable(
  "workspace_app_browsers",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** The Need's name in the app's source. */
    need: text().notNull(),
    machineId: uuid().notNull(),
    /** Exact names and `*.name`, as outside hosts are written. */
    sites: jsonb().$type<string[]>().notNull(),
    /** The app's accounts whose certificate's key may be on that computer for as long as a Visit lasts (ADR 0411 §9). */
    certificates: jsonb().$type<string[]>().notNull().default([]),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    /** When a Visit last opened a browser for it. */
    openedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    unique("workspace_app_browsers_need").on(t.appId, t.need),
    foreignKey({
      name: "workspace_app_browsers_machine_fk",
      columns: [t.orgId, t.machineId],
      foreignColumns: [machines.orgId, machines.id],
    }).onDelete("cascade"),
    index("workspace_app_browsers_machine").on(t.orgId, t.machineId),
  ],
);

/** How a Visit ended: a word of the list in `workspace-apps/visits/state.ts`. */
export type WorkspaceAppVisitEnd =
  | "closed"
  | "step_ended"
  | "idle"
  | "time"
  | "commands"
  | "made_way"
  | "browser_gone"
  | "computer_restarted"
  | "stopped"
  | "taken_back"
  | "switched_off";

/**
 * Who has a Visit in place of its app's code (ADR 0411 §10). `waiting`: a person is asked to come, or an agent's work on it
 * hasn't begun. `person`: one of them has control. `agent`: an agent works in it.
 */
export type WorkspaceAppVisitHeld = "waiting" | "person" | "agent";

/**
 * One session in which an app's code drives a browser (ADR 0411 §1, §6). It is a Step's, by the claim of the try that holds
 * it, or `kept` for a later one. Its id names it on the computer too. An ended one goes with its execution's detail.
 */
export const workspaceAppVisits = pgTable(
  "workspace_app_visits",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    executionId: uuid().notNull(),
    /** The Step that opened it, or took it up last. */
    stepId: uuid().notNull(),
    /** The try of that Step. */
    claim: uuid().notNull(),
    need: text().notNull(),
    machineId: uuid().notNull(),
    sites: jsonb().$type<string[]>().notNull(),
    /** The app's account whose fields the platform types in it, and whose own it is where each person connects theirs. */
    account: text(),
    accountPerson: text(),
    /** Which of a collection, by the app's own key. */
    accountKey: text(),
    /** The connected account whose certificate its browser shows, and whose key is on the computer until it closes. */
    certificateAccountId: uuid(),
    /** Its Step left it open. */
    kept: boolean().notNull().default(false),
    /** Null: its app's code has it. */
    held: text().$type<WorkspaceAppVisitHeld>(),
    /** Since when, and how long it was held before: its time as a Visit stands still meanwhile. */
    heldAt: timestamp({ withTimezone: true }),
    heldMs: bigint({ mode: "number" }).notNull().default(0),
    commands: integer().notNull().default(0),
    /** Null: it waits for a browser, or got none. */
    openedAt: timestamp({ withTimezone: true }),
    usedAt: timestamp({ withTimezone: true }).notNull(),
    endedAt: timestamp({ withTimezone: true }),
    /** Null: it is open. */
    ending: text().$type<WorkspaceAppVisitEnd>(),
    /** The computer may still have its browser open: it is told to close it once the Visit ended. */
    isThere: boolean().notNull().default(true),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_visits_org_fk",
      columns: [t.orgId],
      foreignColumns: [organizations.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_visits_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_visits_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    index("workspace_app_visits_there").on(t.appId).where(sql`${t.isThere}`),
    index("workspace_app_visits_execution").on(t.executionId),
    index("workspace_app_visits_org").on(t.orgId),
    index("workspace_app_visits_app").on(t.appId),
  ],
);

/**
 * The person a Need of an app stands for here: whoever manages the workspace's apps chose them. A Visit is handed to them
 * (ADR 0411 §10), and the app learns nothing of who they are.
 */
export const workspaceAppBoundPeople = pgTable(
  "workspace_app_bound_people",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid()
      .notNull()
      .references(() => workspaceApps.id, { onDelete: "cascade" }),
    /** The Need's name in the app's source. */
    need: text().notNull(),
    userId: text().notNull(),
    approvedByUserId: text().references(() => users.id, { onDelete: "set null" }),
    approvedAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_bound_people_need").on(t.appId, t.need),
    // It ends as they leave the workspace.
    foreignKey({
      name: "workspace_app_bound_people_member_fk",
      columns: [t.orgId, t.userId],
      foreignColumns: [organizationMembers.orgId, organizationMembers.userId],
    }).onDelete("cascade"),
    index("workspace_app_bound_people_user").on(t.orgId, t.userId),
  ],
);

/** `waiting`: nobody came yet. `held`: a person has control. The rest are its ends, as the app's code hears them. */
export type WorkspaceAppHandOffState = "waiting" | "held" | "done" | "given_up" | "out_of_time" | "stopped";

/**
 * A Visit that waits for a person, or that one of them has (ADR 0411 §10). Its row alone says how it stands, and is what the
 * card, the notification and the execution that waits all follow. It goes with its Visit.
 */
export const workspaceAppHandOffs = pgTable(
  "workspace_app_hand_offs",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    appId: uuid().notNull(),
    executionId: uuid().notNull(),
    visitId: uuid().notNull(),
    need: text().notNull(),
    /** What the browser waits for, in the app's own words. */
    doing: text().notNull(),
    /** Who may take control: the members of a channel, where its card is posted, or one person. */
    channelId: uuid(),
    messageId: uuid(),
    personUserId: text().references(() => users.id, { onDelete: "set null" }),
    state: text().$type<WorkspaceAppHandOffState>().notNull().default("waiting"),
    /** Of one that was `stopped`: how its Visit ended. */
    why: text().$type<WorkspaceAppVisitEnd>(),
    /** Until when somebody may still come. */
    dueAt: timestamp({ withTimezone: true }).notNull(),
    /** Who has control, or had it as it ended. */
    controllerUserId: text().references(() => users.id, { onDelete: "set null" }),
    takenAt: timestamp({ withTimezone: true }),
    /** When the picture last reached whoever has control. */
    seenAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    endedAt: timestamp({ withTimezone: true }),
  },
  (t) => [
    foreignKey({
      name: "workspace_app_hand_offs_app_fk",
      columns: [t.appId],
      foreignColumns: [workspaceApps.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_hand_offs_execution_fk",
      columns: [t.executionId],
      foreignColumns: [workspaceAppExecutions.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_hand_offs_visit_fk",
      columns: [t.visitId],
      foreignColumns: [workspaceAppVisits.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "workspace_app_hand_offs_channel_fk",
      columns: [t.orgId, t.channelId],
      foreignColumns: [channels.orgId, channels.id],
    }).onDelete("cascade"),
    // Nobody is asked twice at a time to come to one browser.
    uniqueIndex("workspace_app_hand_offs_open").on(t.visitId).where(sql`${t.state} in ('waiting', 'held')`),
    index("workspace_app_hand_offs_visit").on(t.visitId),
    index("workspace_app_hand_offs_execution").on(t.executionId),
    index("workspace_app_hand_offs_app").on(t.appId),
    index("workspace_app_hand_offs_org").on(t.orgId),
    index("workspace_app_hand_offs_channel").on(t.orgId, t.channelId),
    index("workspace_app_hand_offs_message").on(t.messageId),
  ],
);

/**
 * What a computer still has to let go of (ADR 0411 §7): a browser profile that an app's code deleted, or all an app kept
 * there, once it was deleted or its browser opens elsewhere. A row goes when the computer said that it did, and one that is
 * away is asked as it is back. It outlives the app, so that it names one by no foreign key.
 */
export const workspaceAppBrowserRemovals = pgTable(
  "workspace_app_browser_removals",
  {
    id: uuid()
      .primaryKey()
      .$defaultFn(() => Bun.randomUUIDv7()),
    orgId: uuid().notNull(),
    machineId: uuid().notNull(),
    appId: uuid().notNull(),
    /** Which profile, by the digest its computer knows it by. Null: all of the app's. */
    profile: text(),
    /** When a server last asked for it: no other asks meanwhile. */
    askedAt: timestamp({ withTimezone: true }),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("workspace_app_browser_removals_what").on(t.machineId, t.appId, t.profile).nullsNotDistinct(),
    foreignKey({
      name: "workspace_app_browser_removals_machine_fk",
      columns: [t.orgId, t.machineId],
      foreignColumns: [machines.orgId, machines.id],
    }).onDelete("cascade"),
    index("workspace_app_browser_removals_machine").on(t.orgId, t.machineId),
  ],
);
