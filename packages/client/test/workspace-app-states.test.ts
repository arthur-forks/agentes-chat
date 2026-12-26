import { describe, expect, test } from "bun:test";
import { en as strings } from "@agenteschat/i18n";
import i18next, { type TFunction } from "i18next";
import { ApiError } from "../src/api/http";
import type { AppNotification, AuditRow, ManagedWorkspaceApp, WorkspaceAppStanding } from "../src/index";
import { appToldTitle } from "../src/lib/app-notices";
import { auditPhrase } from "../src/lib/audit";
import { openTarget, targetPath, workspaceHeadline } from "../src/lib/notifications";
import {
  appActError,
  appActs,
  appStandingLine,
  canDeleteApp,
  deletedLine,
  deletingLines,
  managedAppLine,
  takesVersions,
} from "../src/lib/workspace-app-states";

const i18n = i18next.createInstance();
await i18n.init({ lng: "en", resources: { en: { translation: strings } }, interpolation: { escapeValue: false } });
const t = i18n.t as unknown as TFunction;

const paused = (reason: WorkspaceAppStanding["reason"], over: Partial<WorkspaceAppStanding> = {}) =>
  ({
    state: "paused",
    reason,
    reasons: reason ? [reason] : [],
    resumable: false,
    by: null,
    ...over,
  }) as WorkspaceAppStanding;
const LIVE: WorkspaceAppStanding = { state: "live", reasons: [], resumable: false, by: null };
const by = (name: string | null) => ({ name, at: "2025-03-09T12:00:00.000Z" });
const line = (standing: WorkspaceAppStanding, owner: string | null = "Ana Souza") =>
  appStandingLine(
    t,
    { standing, owner: owner === null ? null : { id: "u-ana", name: owner } },
    { workspace: "Northwind", locale: "en" },
  );

const app = (over: Partial<ManagedWorkspaceApp> = {}): ManagedWorkspaceApp => ({
  id: "app-1",
  handle: "orders",
  name: "Orders",
  description: "The orders of the shop.",
  draft: false,
  owner: { id: "u-ana", name: "Ana Souza" },
  standing: LIVE,
  version: 3,
  hasPage: true,
  level: "use",
  audience: { everyone: false, roles: 0, people: 0 },
  tools: 0,
  offered: 0,
  agents: 0,
  asks: false,
  signIns: [],
  ...over,
});

describe("before an app is deleted", () => {
  test("whoever deletes it reads what goes, what stays, and where a sign-in of it may still be listed", () => {
    expect(deletingLines(t, app())).toEqual([
      "Its data, files, Versions and accounts are deleted now and for good. Its posts stay, marked as from a deleted app.",
      "The server's backups may keep a copy for some days.",
    ]);
    const signIns = ["login.example.com", "mail.example.com"];
    expect(deletingLines(t, app({ signIns }))[1]).toBe(
      "Sign-ins it holds at login.example.com and mail.example.com may stay listed there. Remove them at the service.",
    );
  });

  test("afterwards it is told which services it couldn't log out of", () => {
    expect(deletedLine(t, app(), [])).toEqual({ text: "Orders was deleted.", all: true });
    expect(deletedLine(t, app(), ["mail.example.com"])).toEqual({
      text: "It could not log out of mail.example.com. It is deleted all the same.",
      all: false,
    });
  });

  test("it can be deleted however it stands, but not once the whole workspace is being deleted", () => {
    expect(canDeleteApp(paused("workspace_hold"))).toBe(true);
    expect(canDeleteApp({ ...LIVE, state: "archived" })).toBe(true);
    expect(canDeleteApp(paused("deleting"))).toBe(false);
  });
});

describe("why an app doesn't act", () => {
  test("a person's pause names them, and still reads once their account is gone", () => {
    expect(line(paused("person", { by: by("Bruno") }))).toStartWith("Paused by Bruno. People can read it.");
    expect(line(paused("person", { by: by(null) }))).toStartWith("Paused. People can read it.");
  });

  test("a Draft whose owner left names who has it now, where somebody does", () => {
    expect(line(paused("owner_left"), "Ana Souza")).toEndWith("It is now Ana Souza's, who can resume it.");
    expect(line(paused("owner_left"), null)).toEndWith("The person who owned it left the workspace.");
  });

  test("the workspace on hold names the workspace, and one being deleted says it itself", () => {
    expect(line(paused("workspace_hold"))).toStartWith("Northwind is on hold");
    expect(line(paused("deleting"))).toBeNull();
    expect(line(LIVE)).toBeNull();
  });

  test("one agentes.chat holds says who was told, where its owner was and is still there", () => {
    const told = paused("app_hold", { ownerTold: true });
    expect(line(told)).toBe("Paused by agentes.chat. Its owner, Ana Souza, was told.");
    for (const said of [line(told, null), line(paused("app_hold", { ownerTold: false })), line(paused("app_hold"))])
      expect(said).toBe("Paused by agentes.chat.");
    // Archived meanwhile, it is still what nobody but agentes.chat ends.
    const archived = { ...told, state: "archived" as const, by: by("Bruno") };
    expect(line(archived)).toBe("Paused by agentes.chat. Its owner, Ana Souza, was told.");
    expect(appActs(archived)).toEqual([]);
  });

  test("an Archived app says by whom and when, with the year of another one", () => {
    expect(line({ ...LIVE, state: "archived", by: by("Bruno") })).toStartWith("Archived by Bruno on Mar 9, 2025.");
    expect(line({ ...LIVE, state: "archived", by: by(null) })).toStartWith("Archived on Mar 9, 2025.");
  });
});

describe("what whoever looks after it may do", () => {
  test("a pause a person ends is resumed; one of the platform's own can only be added to", () => {
    expect(appActs(LIVE)).toEqual(["pause", "archive"]);
    expect(appActs(paused("killed", { resumable: true }))).toEqual(["resume", "archive"]);
    expect(appActs(paused("database"))).toEqual(["pause", "archive"]);
    expect(appActs({ ...LIVE, state: "archived" })).toEqual(["restore"]);
  });

  test("a person's pause under a platform one is still theirs to end", () => {
    expect(appActs(paused("computing", { reasons: ["computing", "person"], resumable: true }))[0]).toBe("resume");
  });

  test("nothing resumes while the whole workspace waits", () => {
    const held = paused("workspace_hold", { reasons: ["workspace_hold", "person"], resumable: true });
    expect(appActs(held)).toEqual(["archive"]);
  });

  test("nor while agentes.chat holds the app, which people may still pause and archive", () => {
    expect(appActs(paused("app_hold"))).toEqual(["pause", "archive"]);
    const theirs = paused("app_hold", { reasons: ["app_hold", "person"], resumable: true });
    expect([appActs(theirs), takesVersions(theirs)]).toEqual([["archive"], false]);
  });

  test("nothing at all while the workspace is being deleted, which takes no change", () => {
    expect(appActs(paused("deleting"))).toEqual([]);
    expect(appActs(paused("deleting", { reasons: ["deleting", "person"], resumable: true }))).toEqual([]);
  });

  test("a restore the owner's Drafts leave no room for says whose they are", () => {
    const full = new ApiError(409, "workspace_app.drafts_limit", "Too many", { max: 5 });
    expect(appActError(t, full, app(), "u-bruno")).toStartWith("Ana Souza has 5 Drafts");
    expect(appActError(t, full, app(), "u-ana")).toStartWith("You have 5 Drafts");
  });
});

describe("an app in the list of all of them", () => {
  test("its owner, its live Version, who can use it and what agents may be given", () => {
    const shared = app({ audience: { everyone: false, roles: 1, people: 3 }, tools: 5, offered: 2 });
    expect(managedAppLine(t, shared)).toBe("Ana Souza · Version 3 · 1 role and 3 people · Offered to agents: 2 of 5");
    expect(managedAppLine(t, app())).toBe("Ana Souza · Version 3 · Only its owner");
    expect(managedAppLine(t, app({ tools: 1, offered: 1, agents: 2 }))).toEndWith(
      "Offered to agents: 1 of 1 · 2 agents",
    );
  });

  test("nobody's, or with nothing live", () => {
    expect(managedAppLine(t, app({ owner: null }))).toBe("No owner · Version 3");
    expect(managedAppLine(t, app({ owner: { id: "u", name: "" } }))).toStartWith("No owner · ");
    expect(managedAppLine(t, app({ version: null, draft: true }))).toBe("Ana Souza · Nothing live yet");
  });
});

const notice = (kind: AppNotification["kind"], reason?: string, workspaceAppId?: string) =>
  ({ kind, latest: { reason }, source: { workspaceAppId, label: "Orders" }, actors: [] }) as unknown as AppNotification;

test("until when the live Version works is said only of a day to come", () => {
  const says = (until?: string) =>
    appToldTitle(
      t,
      { ...notice("workspace_app_update"), latest: { statusTo: "ready", version: 9, ...(until && { until }) } },
      "u-ana",
      "en",
    );
  const ready = "Orders has an update ready to go live";
  expect(says("2099-12-20T12:00:00.000Z")).toBe(`${ready}. The live Version works until December 20, 2099.`);
  expect(says("2020-12-20T12:00:00.000Z")).toBe(ready);
  expect(says()).toBe(ready);
});

test("a notice says what happened, a reason of a newer server's too, and opens where the app is managed", () => {
  const says = (n: AppNotification) => t(workspaceHeadline(n) as never, { name: "Orders" }) as string;
  expect(says(notice("workspace_app_paused", "owner_left"))).toBe("Orders was paused because its owner left");
  expect(says(notice("workspace_app_paused", "files"))).toBe(
    "Orders was paused because some of its files are missing from the storage",
  );
  expect(says(notice("workspace_app_paused", "something_new"))).toBe("Orders was paused");
  expect(says(notice("workspace_app_passed"))).toBe("Orders is now yours to look after");
  const path = (n: AppNotification) => {
    const target = openTarget(n);
    return target && targetPath("o1", target);
  };
  expect(path(notice("workspace_app_paused", "killed", "app-1"))).toBe("/org/o1/app-manage/app-1");
  expect(path(notice("workspace_app_paused", "computing"))).toBe("/org/o1/settings/connectors");
  // An account of the reader's own is theirs alone, wherever the app is managed.
  const own = (reason: string) => {
    const n = notice("workspace_app_account", reason, "app-1");
    return { ...n, source: { ...n.source, own: true } } as AppNotification;
  };
  expect(says(own("refused"))).toBe("Your account in Orders needs reconnecting");
  expect(says(own("new_host"))).toBe("Orders asks to use your account at a new address");
  expect(path(own("new_host"))).toBe("/org/o1/settings/lent/app-1");
  // One the app was never lent is asked for on the card before its page.
  const another = notice("workspace_app_account", "new_account", "app-1");
  another.source.appHandle = "orders";
  expect(says(another)).toBe("Orders asks to use another account of yours");
  expect(path(another)).toBe("/org/o1/apps/orders");
  expect(path(notice("workspace_app_account", "refused", "app-1"))).toBe("/org/o1/app-manage/app-1");
});

test("Halted work of an app says how much waits for me and why, and opens the app's activity", () => {
  const halted = (latest: object, kind: AppNotification["kind"] = "workspace_app_halted") => {
    const n = notice(kind, undefined, "app-1");
    return { ...n, latest: { function: "renew", ...latest } } as AppNotification;
  };
  const says = (n: AppNotification) => appToldTitle(t, n, "u-ana", "en");
  expect(says(halted({ halted: 40, reason: "step_failed", step: "ask the portal" }))).toBe(
    "40 halted executions of Orders wait for your decision: the step “ask the portal” failed",
  );
  expect(says(halted({ halted: 1, reason: "too_old" }))).toBe(
    "1 halted execution of Orders waits for your decision: the time limit was reached",
  );
  // A newer server's reason, or none.
  expect(says(halted({ halted: 2, reason: "something_new" }))).toBe(
    "2 halted executions of Orders wait for your decision",
  );
  expect(says(halted({ halted: 2 }, "workspace_app_halted_over"))).toBe(
    "2 halted executions of Orders were cancelled, for nobody decided on them in 30 days",
  );
  const target = openTarget(halted({ halted: 1 }));
  expect(target && targetPath("o1", target)).toBe("/org/o1/app-manage/app-1?tab=activity");
});

test("a webhook's notices name it, say how many calls wait for me and why, and open its own page", () => {
  const told = (kind: AppNotification["kind"], latest: object) => {
    const n = notice(kind, undefined, "app-1");
    return { ...n, latest: { webhook: "payments", ...latest } } as AppNotification;
  };
  const failing = told("workspace_app_halted", { halted: 40, reason: "failed" });
  expect(appToldTitle(t, failing, "u-ana", "en")).toBe(
    "40 halted calls to payments of Orders wait for your decision: the code failed",
  );
  expect(appToldTitle(t, told("workspace_app_halted", { halted: 1, reason: "something_new" }), "u-ana", "en")).toBe(
    "1 halted call to payments of Orders waits for your decision",
  );
  expect(appToldTitle(t, told("workspace_app_halted_over", { halted: 2 }), "u-ana", "en")).toBe(
    "2 halted calls to Orders were discarded, for nobody decided on them in 30 days",
  );
  const paused = told("workspace_app_paused", { reason: "webhook" });
  expect(t(workspaceHeadline(paused) as never, { name: "Orders", webhook: "payments" }) as string).toBe(
    "The webhook payments of Orders was paused because its calls kept failing",
  );
  for (const n of [failing, paused]) {
    const target = openTarget(n);
    expect(target && targetPath("o1", target)).toBe("/org/o1/app-manage/app-1/webhooks/payments");
  }
});

test("a schedule's notices name it, count its failures only once there are more, and open its own page", () => {
  const told = (kind: AppNotification["kind"], latest: object) =>
    ({ ...notice(kind, undefined, "app-1"), latest: { schedule: "morning", ...latest } }) as AppNotification;
  const failed = told("workspace_app_halted", { halted: 1, reason: "failed" });
  expect(appToldTitle(t, failed, "u-ana", "en")).toBe("The schedule morning of Orders failed");
  expect(appToldTitle(t, told("workspace_app_halted", { halted: 4, reason: "failed" }), "u-ana", "en")).toBe(
    "The schedule morning of Orders failed 4 times in a row",
  );
  const paused = told("workspace_app_paused", { reason: "schedule" });
  expect(t(workspaceHeadline(paused) as never, { name: "Orders", schedule: "morning" }) as string).toBe(
    "The schedule morning of Orders was paused because it kept failing",
  );
  for (const n of [failed, paused]) {
    const target = openTarget(n);
    expect(target && targetPath("o1", target)).toBe("/org/o1/app-manage/app-1/schedules/morning");
  }
});

test("a notice about what an app hears, or a place it lost, says what became of it, and opens where its code is told again", () => {
  const told = (kind: AppNotification["kind"], latest: object) =>
    ({ ...notice(kind, undefined, "app-1"), latest: { messages: true, ...latest } }) as AppNotification;
  const skipped = told("workspace_app_halted", { halted: 2, reason: "failed" });
  expect(appToldTitle(t, skipped, "u-ana", "en")).toBe(
    "Orders skipped 2 messages in a row, because its code failed on them",
  );
  const paused = told("workspace_app_paused", { reason: "messages" });
  expect(t(workspaceHeadline(paused) as never, { name: "Orders" }) as string).toBe(
    "Orders no longer hears messages, because its code kept failing on them",
  );
  const lost = told("workspace_app_halted", { messages: undefined, takenBack: true, halted: 1, reason: "failed" });
  expect(appToldTitle(t, lost, "u-ana", "en")).toBe(
    "Orders may still keep copies of a place taken back from it, because its code failed",
  );
  for (const n of [skipped, paused, lost]) {
    const target = openTarget(n);
    expect(target && targetPath("o1", target)).toBe("/org/o1/app-manage/app-1?tab=activity");
  }
});

test("work that waits for a computer is told by the computer, never as halted, and opens the app's activity", () => {
  const away = { ...notice("workspace_app_halted", undefined, "app-1"), latest: { computer: "Studio", halted: 12 } };
  expect(appToldTitle(t, away as AppNotification, "u-ana", "en")).toBe(
    "Orders is waiting for Studio, which is offline",
  );
  const target = openTarget(away as AppNotification);
  expect(target && targetPath("o1", target)).toBe("/org/o1/app-manage/app-1?tab=activity");
});

test("Halted Listeners are told by the one that kept ending, or all at once with the limit, and open the app's activity", () => {
  const halted = (latest: object) =>
    ({ ...notice("workspace_app_halted", undefined, "app-1"), latest }) as AppNotification;
  const says = (latest: object) => appToldTitle(t, halted(latest), "u-ana", "en");
  expect(says({ listener: "whatsapp", halted: 1, reason: "endings" })).toBe(
    "whatsapp of Orders is halted: it ended 5 times in a row",
  );
  expect(says({ listener: "whatsapp", halted: 3, reason: "endings" })).toStartWith("3 Listeners of Orders are halted");
  expect(says({ halted: 3, reason: "computing" })).toBe(
    "The Listeners of Orders are halted. Its code computed for too long 5 times in a row.",
  );
  const target = openTarget(halted({ listener: "whatsapp", halted: 1, reason: "endings" }));
  expect(target && targetPath("o1", target)).toBe("/org/o1/app-manage/app-1?tab=activity");
});

test("the audit log says what was done to a Listener, and that a start took others with it", () => {
  const says = (action: string, details: object = {}) =>
    auditPhrase(t, {
      action: `workspace_app.${action}`,
      details: { app: "Orders", listener: "whatsapp", ...details },
      target: { type: "workspace_app", id: "app-1" },
      actor: { type: "person", id: null, name: null },
    } as unknown as AuditRow);
  const reach = ["requested", "approved", "declined", "taken_back"].map((what) =>
    says(`reach_${what}`, { kind: "listener" }),
  );
  const said = [...reach, says("listener_started"), says("listener_stopped"), says("listener_restarted")];
  for (const one of said) expect(one).toMatch(/whatsapp|Orders/);
  expect(new Set(said).size).toBe(said.length);
  expect(says("listener_started", { count: 4 })).toBe("Started 4 halted Listeners of the Workspace app Orders");
});

test("the audit log tells a schedule agentes.chat paused from one somebody switched off", () => {
  const said = ["paused", "resumed", "switched_off", "switched_on"].map((done) =>
    auditPhrase(t, {
      action: `workspace_app.schedule_${done}`,
      details: { app: "Orders", schedule: "morning" },
      target: { type: "workspace_app", id: "app-1" },
      actor: { type: "person", id: null, name: null },
    } as unknown as AuditRow),
  );
  for (const one of said) expect(one).toMatch(/morning.*Orders/);
  expect(new Set(said).size).toBe(said.length);
});

test("the audit log says what was done to a webhook, never its address", () => {
  const says = (action: string, details: object = {}) =>
    auditPhrase(t, {
      action: `workspace_app.${action}`,
      details: { app: "Orders", webhook: "payments", ...details },
      target: { type: "workspace_app", id: "app-1" },
      actor: { type: "person", id: null, name: null },
    } as unknown as AuditRow);
  const said = [
    says("webhook_calls_retried", { count: 3 }),
    says("webhook_calls_discarded", { count: 1 }),
    says("webhook_paused"),
    says("webhook_resumed"),
    says("webhook_address_made"),
    says("webhook_secret_made"),
    says("reach_approved", { kind: "webhook" }),
    says("reach_taken_back", { kind: "webhook" }),
  ];
  for (const one of said) expect(one).toMatch(/payments/);
  expect(new Set(said).size).toBe(said.length);
  expect(said[0]).toContain("3");
});

test("the audit log says who stopped an app, and why where agentes.chat did", () => {
  const says = (action: string, reason?: string) =>
    auditPhrase(t, {
      action: `workspace_app.${action}`,
      details: { app: "Orders", ...(reason ? { reason } : {}) },
      target: { type: "workspace_app", id: "app-1" },
      actor: { type: reason ? "system" : "person", id: null, name: null },
    } as unknown as AuditRow);
  expect(says("paused")).toBe("Paused the Workspace app Orders");
  expect(says("held")).toBe("agentes.chat paused the Workspace app Orders");
  expect(says("released")).toBe("Ended agentes.chat's pause of the Workspace app Orders");
  expect(says("paused", "killed")).toBe("Paused the Workspace app Orders: its code kept being ended");
  expect(says("paused", "files")).toEndWith("some of its files are missing from the storage");
  expect(says("resumed")).toBe("Resumed the Workspace app Orders");
  expect(says("deleted")).toBe("Deleted the Workspace app Orders");
  expect(says("resumed", "database")).toBe("Ended agentes.chat's pause of the Workspace app Orders");
  expect(says("executions_retried")).toBe("Tried 1 halted execution of the Workspace app Orders again");
  expect(says("computing_reached")).toStartWith("Paused the Workspace apps until tomorrow");
});
