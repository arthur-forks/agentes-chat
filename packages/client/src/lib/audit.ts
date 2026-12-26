import type { TFunction } from "i18next";
import type { AuditQuery, AuditRow, WorkspaceAppMakes } from "../api/types";
import { serviceKey, toolActivity } from "./activity";
import { approvalTitle, isBranchPush } from "./approval-words";
import { billingHoldOf } from "./billing";
import { reviewFlaggedOf } from "./errors";
import { formatInt, formatShortDate, joinNames, lowerFirst } from "./format";
import { COMPUTERS_ROW } from "./roles";
import { stepLabel, toolWhy, toolWords } from "./work";

/*
 * Configurações › Auditoria in words, for the web and the phone alike: the shortcuts on top, a row's sentence
 * (who, what), the line under it (about what, asked by whom, where), how it ended and its panel's facts.
 */

export const TOOL_CALL = "tool.call";
/** Whoever runs the server read one piece of what the workspace wrote, for a stated purpose (the reveal door). */
export const OPERATOR_READ = "operator.content_read";
/** Whoever runs the server answered a member's support request, by email to their account's address. */
export const OPERATOR_REPLIED = "operator.support_replied";
const byOperator = (row: AuditRow) => row.action === OPERATOR_READ || row.action === OPERATOR_REPLIED;
/** Whoever runs the server tells the workspace, afterwards, that it read content to investigate suspected abuse. */
export const OPERATOR_DISCLOSED = "operator.content_review_disclosed";

/** The shortcuts over the list: one view at a time. */
export type AuditShow = "all" | "problems" | "waiting" | "people";
export const AUDIT_SHOWS: readonly AuditShow[] = ["all", "problems", "waiting", "people"];

/**
 * What a shortcut and the agent filter (an agent's id, or null for every agent) ask the server. An agent: what it did
 * and what people applied from its cards (`via`, ADR 0137).
 */
export function auditQueryOf(show: AuditShow, agentId: string | null): AuditQuery {
  const agent: AuditQuery = agentId ? { via: agentId } : {};
  if (show === "problems") return { ...agent, outcome: ["refused", "failed"] };
  if (show === "waiting") return { ...agent, waiting: true };
  if (show === "people") return { actorType: "person", kind: "change" };
  return agent;
}

export const auditStr = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);

/** A call that didn't go through: refused (by the Tool Gateway, a rule, a person) or failed. */
const notThrough = (row: AuditRow) =>
  row.action === TOOL_CALL && (row.outcome === "refused" || row.outcome === "failed");

/**
 * A row's reason as its panel says it: a billing hold's code (ADR 0079) and the category an automatic review hold
 * names (`review.<category>`) in words, never as they come. A call that didn't go through says why only in words, by
 * its refusal's code (`details.refusal`, as its line in the chat): what the tool said goes to the technical part.
 * A disclosure has no reason: its panel says there how many items and which days, as the list does under its row.
 */
export function auditReason(t: TFunction, row: AuditRow, locale?: string): string | null {
  if (row.action === OPERATOR_DISCLOSED) return operatorReviewed(t, row, locale ?? "en");
  if (byOperator(row)) return operatorWhy(t, row);
  if (notThrough(row)) return toolWhy(t, { refusal: auditStr(row.details.refusal) });
  const reason = auditStr(row.details.reason);
  if (!reason || row.action !== "organization.standing_changed" || row.details.to !== "hold") return reason;
  const billing = billingHoldOf({ state: "hold", reason });
  if (billing) return t(`standing.notification.billing.${billing}`);
  const flagged = reviewFlaggedOf(reason);
  return flagged ? t(`standing.cloud.reviewWhat.${flagged}`) : reason;
}

/** Who did it, by name; null for the system (its sentence stands alone). */
export function auditActorName(t: TFunction, row: AuditRow): string | null {
  if (row.actor.type === "system") return null;
  return row.actor.name ?? t("audit.removed");
}

/** "Usou o Gmail", "Criou uma tarefa", "Aprovou um pedido", "Criou uma rotina". */
export function auditPhrase(t: TFunction, row: AuditRow, locale?: string): string {
  if (row.action === TOOL_CALL) {
    const kind = auditStr(row.details.kind);
    const connector = auditStr(row.details.connector);
    // Refused or failed, nothing was done: never "Used…" or "Created…".
    if (notThrough(row)) {
      if (connector) return t("audit.call.tried", { app: connector });
      if (kind === "computer") return t("audit.call.triedComputer");
      return t("audit.call.triedTool", { tool: toolWords(t, row.target.id ?? "", locale) });
    }
    if (connector) return t(kind === "read" ? "audit.call.consulted" : "audit.call.used", { app: connector });
    if (kind === "computer") return t("audit.call.computer");
    // The chat's words for our own tools ("Criou uma tarefa"); its guesses from a name's prefix ("Leu o
    // Drive" for `drive_delete`) only fit reads, so anything else says the tool's name.
    const guessed = toolActivity(row.target.id, null, null);
    const activity =
      (guessed.kind === "consulting" || guessed.kind === "readingDrive") && kind !== "read"
        ? { kind: "usingTool" as const }
        : guessed;
    return stepLabel(t, { ...activity, tool: row.target.id ?? "" }, locale);
  }
  if (row.action === OPERATOR_READ) {
    const { type } = row.target;
    const what = row.details.direct === true ? "direct" : isReadKind(type) ? READ_KINDS[type] : "other";
    return t("audit.operatorRead.sentence", { who: operatorWho(t, row), what: t(`audit.operatorRead.what.${what}`) });
  }
  if (row.action === OPERATOR_REPLIED) return t("audit.operatorReply.sentence", { who: operatorWho(t, row) });
  if (row.action === OPERATOR_DISCLOSED) return t("audit.operatorReview.sentence", { who: operatorWho(t, row) });
  if (row.action === "organization.accent_changed") return t("audit.change.accentChanged");
  if (row.action === "organization.agents_paused") return t("audit.change.agentsPaused");
  if (row.action === "organization.agents_resumed") return t("audit.change.agentsResumed");
  if (row.action === "drive.link_ended") return t("audit.change.publicLinkEnded");
  if (row.action === "drive.link_restored") return t("audit.change.publicLinkRestored");
  // A person sent a routine back to its agent, retiring its script (ADR 0317).
  if (row.action === "routine.script_undone") return t("audit.change.routineScriptUndone");
  if (row.action === "agent.merged_without_asking") {
    return t("audit.change.mergedWithoutAsking", { repo: row.target.id ?? "" });
  }
  if (row.action === "agent.approval_rule_added") return t("audit.change.approvalRuleAdded");
  if (row.action === "agent.approval_rule_removed") return t("audit.change.approvalRuleRemoved");
  const [area = "", rest = ""] = row.action.split(".");
  if (area === "coding") {
    const what = (["destination_changed", "started", "sent", "stopped", "merged"] as const).find((s) => s === rest);
    if (what) return t(`coding.audit.${what}`);
  }
  if (area === "approval") {
    const status = (["approved", "refused", "expired"] as const).find((s) => s === rest);
    if (status) return t(`audit.change.approval.${status}`);
  }
  // An outside collaborator (ADR 0191): who they work for, as it was when it happened.
  const outsideOf = auditStr(row.details.outsideOf);
  const outside = OUTSIDE_ACTIONS[row.action];
  if (outsideOf && outside) return t(`audit.change.outside.${outside}`, { outsideOf });
  if (area === "member") {
    const what = (["joined", "left", "role_changed"] as const).find((s) => s === rest);
    if (what) return t(`audit.change.member.${what}`);
  }
  // "Quem pode…" (ADR 0085 addendum of 2026-11-13): the row, in the permission's own words.
  if (row.action === "role.permission_set") {
    const key = auditStr(row.details.row);
    if (key === COMPUTERS_ROW) return t("audit.change.role.permission_set_computers");
    if (key) return t("audit.change.role.permission_set", { short: t(`permissions.${key}.short` as never) });
  }
  // An app's data taken out (ADR 0404): the app's name as it was then.
  if (row.action === "workspace_app.data_downloaded")
    return t("audit.change.workspaceAppData", { app: auditStr(row.details.app) ?? "" });
  // Its files, taken out and restored (ADR 0415 §10, §11): never a path or a folder, which are the app's own data.
  if (row.action === "workspace_app.files_downloaded")
    return t(`audit.change.workspaceAppFiles.${row.details.oneFolder ? "folder" : "all"}`, {
      app: auditStr(row.details.app) ?? "",
    });
  if (row.action === "workspace_app.files_restored")
    return t("audit.change.workspaceAppFiles.restored", {
      app: auditStr(row.details.app) ?? "",
      count: Number(row.details.count) || 1,
    });
  // What an app told people by itself (ADR 0409 §11): how many, never its words.
  if (row.action === "workspace_app.notified")
    return t("audit.change.workspaceAppNotified", { count: Number(row.details.people) || 0 });
  // A person's word on Durable executions of an app (ADR 0405 §6, §7): how many, never what they were about.
  const decided = APP_EXECUTION_DECISIONS.find((what) => row.action === `workspace_app.executions_${what}`);
  if (decided)
    return t(`audit.change.workspaceAppExecutions.${decided}`, {
      app: auditStr(row.details.app) ?? "",
      count: Number(row.details.count) || 1,
    });
  // Calls to an app's webhook and the webhook itself (ADR 0406 §10), never with an address or what a call brought.
  const hook = WEBHOOK_CHANGES[row.action];
  if (hook)
    return t(`audit.change.workspaceAppWebhook.${hook}`, {
      app: auditStr(row.details.app) ?? "",
      webhook: auditStr(row.details.webhook) ?? "",
      count: Number(row.details.count) || 1,
    });
  // One of its schedules (ADR 0406 §10).
  const scheduled = SCHEDULE_CHANGES[row.action];
  if (scheduled)
    return t(`audit.change.workspaceAppSchedule.${scheduled}`, {
      app: auditStr(row.details.app) ?? "",
      schedule: auditStr(row.details.schedule) ?? "",
    });
  // What it posted in a channel (ADR 0409 §10), and the answers to that, which its code is told of.
  const post = APP_POSTS.find((what) => row.action === `workspace_app.${what}`);
  if (post) return t(`audit.change.workspaceAppPost.${post}`);
  const messages = MESSAGE_CHANGES[row.action];
  if (messages) return t(`audit.change.workspaceAppMessages.${messages}`, { app: auditStr(row.details.app) ?? "" });
  // Work it gave an agent (ADR 0409 §12), and what the agent's manager lets it give.
  if (row.action === "workspace_app.work_given")
    return t("audit.change.workspaceAppAgent.gave", {
      agent: auditStr(row.details.agent) ?? t("audit.change.area.agent"),
    });
  if (row.action === "workspace_app.agent_work_changed")
    return t(`audit.change.workspaceAppAgent.${row.details.isOn === true ? "on" : "off"}`, {
      app: auditStr(row.details.app) ?? "",
      agent: auditStr(row.details.agent) ?? t("audit.change.area.agent"),
      share: Number(row.details.share) || 0,
    });
  // A browser it opened on a computer (ADR 0411 §13), never with what it did there.
  if (row.action === "workspace_app.visit")
    return t("audit.change.workspaceAppReach.browserOpened", {
      computer: auditStr(row.details.computer) ?? t("audit.change.area.machine"),
      host: sitesSaid(t, row),
    });
  if (row.action === "workspace_app.hand_off_taken")
    return t("audit.change.workspaceAppReach.browserTaken", {
      app: auditStr(row.details.app) ?? "",
      computer: auditStr(row.details.computer) ?? t("audit.change.area.machine"),
    });
  if (row.action === "workspace_app.browser_profiles_deleted")
    return t("audit.change.workspaceAppReach.profilesDeleted", {
      app: auditStr(row.details.app) ?? "",
      computer: auditStr(row.details.computer) ?? t("audit.change.area.machine"),
    });
  // One of its Listeners (ADR 0407 §10). Which key of it is the app's own data, which no entry has.
  const listening = LISTENER_CHANGES[row.action];
  if (listening) {
    const count = Number(row.details.count) || 1;
    const what = listening === "started" && count > 1 ? "startedTogether" : listening;
    return t(`audit.change.workspaceAppListener.${what}`, {
      app: auditStr(row.details.app) ?? "",
      listener: auditStr(row.details.listener) ?? "",
      count,
    });
  }
  // A file, a page or a task that it made: whose is said by its actor (ADR 0409 §9).
  const made = Object.hasOwn(MADE_CHANGES, row.action) ? MADE_CHANGES[row.action as keyof typeof MADE_CHANGES] : null;
  if (made)
    return t("audit.change.pattern", {
      verb: t(`audit.change.verb.${made}`),
      area: t(`audit.change.area.${MADE_AREAS[auditStr(row.details.what) as WorkspaceAppMakes] ?? "other"}`),
    });
  const appReach = appReachChange(row);
  if (appReach) {
    const { app, tool, name, host, account, webhook, listener, place, agentName, what } = row.details;
    const is = row.details.kind === "view" ? "view" : (APP_PLACES.find((one) => one === row.details.is) ?? "folder");
    return t(`audit.change.workspaceAppReach.${appReach}`, {
      app: auditStr(app) ?? "",
      tool: auditStr(tool) ?? "",
      host: sitesSaid(t, row) || auditStr(host) || t("audit.change.workspaceAppReach.anySite"),
      account: auditStr(account) ?? "",
      webhook: auditStr(webhook) ?? "",
      listener: auditStr(listener) ?? "",
      // Asked for, none is chosen yet. One the reader may not know of isn't named.
      agent: auditStr(agentName) ?? t("audit.change.area.agent"),
      what: t(`audit.change.workspaceAppReach.places.${what === "pages" || what === "tasks" ? what : "folder"}`),
      place: placeSaid(auditStr(place), is) ?? t(`audit.change.workspaceAppReach.places.${is}`),
      // Of a person it may ask to come, none is chosen as it is asked for.
      who:
        auditStr(name) ??
        t(row.details.kind === "person" ? "agentActions.someone" : "audit.change.workspaceAppReach.everyone"),
    });
  }
  const sharing = FILE_SHARING.find(([action]) => action === row.action);
  if (sharing) {
    const file = auditStr(row.details.title);
    const app = auditStr(row.details.app) ?? "";
    return file
      ? t(`audit.change.workspaceAppFile.${sharing[1]}`, { app, file })
      : t(`audit.change.workspaceAppFile.${sharing[1]}Unnamed`, { app });
  }
  // An account of an outside service it uses (ADR 0408 §7), never with a value.
  const appAccount = APP_ACCOUNTS.find(([one]) => row.action === `workspace_app.account_${one}`)?.[1];
  if (appAccount)
    return t(`audit.change.workspaceAppAccount.${appAccount}`, {
      app: auditStr(row.details.app) ?? "",
      account: auditStr(row.details.account) ?? "",
    });
  const ownAccount = ownAccountChange(row);
  if (ownAccount)
    return t(`audit.change.workspaceAppOwnAccount.${ownAccount}`, {
      app: auditStr(row.details.app) ?? "",
      account: auditStr(row.details.account) ?? "",
    });
  const ownView = ownViewChange(row);
  if (ownView) return t(`audit.change.workspaceAppOwnView.${ownView}`, { app: auditStr(row.details.app) ?? "" });
  const signInClient = SIGN_IN_CLIENTS.find((one) => row.action === `workspace_app.sign_in_client_${one}`);
  if (signInClient)
    return t(`audit.change.workspaceAppSignInClient.${signInClient}`, { host: auditStr(row.details.host) ?? "" });
  // What stopped an app, let it go on or passed it to its next owner (ADR 0401 §7, §9).
  if (area === "workspace_app") {
    const app = auditStr(row.details.app) ?? "";
    const reason = APP_PAUSES.find((why) => why === row.details.reason);
    if (rest === "paused" && reason) return t(`audit.change.workspaceAppPaused.${reason}`, { app });
    const what = rest === "resumed" && reason ? "over" : APP_STATES[rest];
    if (what) return t(`audit.change.workspaceAppState.${what}`, { app });
  }
  const appTool = appToolChange(row);
  if (appTool) {
    const { app, tool } = row.details;
    return t(`audit.change.workspaceAppTool.${appTool}`, { app: auditStr(app) ?? "", tool: auditStr(tool) ?? "" });
  }
  const appVersion = appVersionChange(row);
  if (appVersion) {
    const { app, version } = row.details;
    return t(`audit.change.workspaceAppVersion.${appVersion}`, {
      app: auditStr(app) ?? "",
      version: typeof version === "number" ? version : "",
    });
  }
  // AI apps (ADR 0119): the app's or the token's name, as it was shown when it happened.
  if (area === "apps") {
    const what = (
      ["connected", "scopes_changed", "disconnected", "token_created", "token_revoked", "message_sent"] as const
    ).find((s) => s === rest);
    const app = auditStr(row.details.app) ?? auditStr(row.details.client);
    if (what && app) return t(`audit.change.apps.${what}`, { app });
  }
  // The Vault (ADR 0144): its own sentences, since a value shown or copied and a password manager connected don't
  // read as "<verb> <area>".
  if (area === "vault") {
    const what = VAULT_ACTIONS.find((s) => s === rest);
    // A change to many items at once says how many.
    const count = typeof row.details.count === "number" ? { count: row.details.count } : {};
    if (what) return t(`audit.change.vault.${what}`, count);
  }
  const last = (rest.split("_").at(-1) ?? "").replace("cancelled", "canceled");
  const verb = VERBS.find((v) => v === last) ?? "other";
  const where = AREAS.find((a) => a === area) ?? "other";
  return t("audit.change.pattern", {
    verb: t(`audit.change.verb.${verb}`),
    area: t(`audit.change.area.${where}`),
  });
}

/** The sentence in two parts, so the name can be drawn bold: `name` null for the system. */
export function auditSentence(t: TFunction, row: AuditRow, locale: string): { name: string | null; text: string } {
  const name = auditActorName(t, row);
  const text = auditPhrase(t, row, locale);
  return { name, text: name ? lowerFirst(text, locale) : text };
}

/** What the operator can read one piece of, as the entry's target names it, in words. */
const READ_KINDS = {
  message: "message",
  run_step: "run_step",
  agent: "agent",
  routine: "routine",
  task: "task",
  channel: "channel",
  connection: "connection",
  support_request: "support_request",
  app: "app",
  app_tool: "app",
  app_skill: "app",
  app_host: "app",
  app_version: "app_version",
  app_execution: "app_work",
  app_webhook_call: "app_work",
} as const;
const isReadKind = (kind: string): kind is keyof typeof READ_KINDS => Object.hasOwn(READ_KINDS, kind);

/** Who the operator is to the workspace's people: on agentes.chat's own servers, its support. */
const operatorWho = (t: TFunction, row: AuditRow) =>
  t(row.details.cloud === true ? "audit.operatorRead.who.cloud" : "audit.operatorRead.who.server");

/**
 * Under a disclosure's sentence, the count first: "12 items · Nov 3 to Nov 9", or "1 item · Nov 3" when both ends are
 * one day here. The year shows when either date is of another one. Null for an entry without its period.
 */
function operatorReviewed(t: TFunction, row: AuditRow, locale: string) {
  const [from, to] = [auditStr(row.details.from), auditStr(row.details.to)];
  if (!from || !to || Number.isNaN(Date.parse(from) + Date.parse(to))) return null;
  const count = Number(row.details.count) || 0;
  const thisYear = new Date().getFullYear();
  const year = [from, to].some((iso) => new Date(iso).getFullYear() !== thisYear);
  const [first, last] = [formatShortDate(locale, from, year), formatShortDate(locale, to, year)];
  const items = t("audit.operatorReview.items", { count, value: formatInt(locale, count) });
  return `${items} · ${first === last ? first : t("audit.operatorReview.period", { from: first, to: last })}`;
}

/**
 * Under the operator's sentence. A read: at whose request and how that request arrived, or to diagnose a run. An
 * answer: whose support request. Then whether an AI assistant read or wrote with them. Never the operator's own
 * words: the entry holds none.
 */
function operatorWhy(t: TFunction, row: AuditRow): string | null {
  const name = row.onBehalfOf?.name ?? t("audit.removed");
  const source = auditStr(row.details.source);
  const how =
    source === "form" || source === "offer"
      ? "app"
      : source === "email"
        ? "email"
        : source === "operator"
          ? row.details.cloud === true
            ? "support"
            : "operator"
          : "plain";
  const why =
    row.action === OPERATOR_REPLIED
      ? t("audit.operatorReply.request", { name })
      : row.details.purpose === "fault"
        ? t("audit.operatorRead.fault")
        : row.details.purpose === "member_request"
          ? t(`audit.operatorRead.request.${how}`, { name })
          : null;
  return (
    [why, row.details.assistedByAi === true ? t("audit.operatorRead.ai") : null].filter(Boolean).join(" · ") || null
  );
}

/** The actions whose details carry `outsideOf` (ADR 0191), by their sentence. */
const OUTSIDE_ACTIONS: Record<string, "approved" | "removed" | "left"> = {
  "join_request.approved": "approved",
  "member.removed": "removed",
  "member.left": "left",
};

/**
 * What was asked, approved or taken back of whom an app is open to, of the hosts it calls and of the tools it asks to
 * offer (ADR 0401 §3). A tool approved has its own entry, `workspace_app.tool_offered`.
 */
function appReachChange({ action, details }: AuditRow) {
  if (details.kind === "host" || details.kind === "web")
    return Object.hasOwn(HOST_CHANGES, action) ? HOST_CHANGES[action as keyof typeof HOST_CHANGES] : null;
  if (details.kind === "account")
    return Object.hasOwn(ACCOUNT_CHANGES, action) ? ACCOUNT_CHANGES[action as keyof typeof ACCOUNT_CHANGES] : null;
  if (details.kind === "webhook")
    return Object.hasOwn(WEBHOOK_REACH, action) ? WEBHOOK_REACH[action as keyof typeof WEBHOOK_REACH] : null;
  if (details.kind === "listener")
    return Object.hasOwn(LISTENER_REACH, action) ? LISTENER_REACH[action as keyof typeof LISTENER_REACH] : null;
  if (details.kind === "agent")
    return Object.hasOwn(AGENT_CHANGES, action) ? AGENT_CHANGES[action as keyof typeof AGENT_CHANGES] : null;
  if (details.kind === "browser")
    return Object.hasOwn(BROWSER_CHANGES, action) ? BROWSER_CHANGES[action as keyof typeof BROWSER_CHANGES] : null;
  if (details.kind === "person")
    return Object.hasOwn(PERSON_CHANGES, action) ? PERSON_CHANGES[action as keyof typeof PERSON_CHANGES] : null;
  if (details.kind === "notify")
    return Object.hasOwn(NOTIFY_CHANGES, action) ? NOTIFY_CHANGES[action as keyof typeof NOTIFY_CHANGES] : null;
  if (details.kind === "makes")
    return Object.hasOwn(MAKES_CHANGES, action) ? MAKES_CHANGES[action as keyof typeof MAKES_CHANGES] : null;
  // What it may ask of people reads as a place it is given: see `is` where the entry is said.
  if (details.kind === "view")
    return action === "workspace_app.reach_approved"
      ? "placeApproved"
      : Object.hasOwn(PLACE_CHANGES, action)
        ? PLACE_CHANGES[action as keyof typeof PLACE_CHANGES]
        : null;
  if (details.kind === "place") {
    const does = !details.posts ? "place" : details.reads === false ? "post" : "both";
    if (action === "workspace_app.reach_approved") {
      if (details.again) return "placeAgain";
      return details.history && does !== "post" ? (`${does}History` as const) : (`${does}Approved` as const);
    }
    if (does !== "place" && Object.hasOwn(POST_CHANGES, action))
      return `${does}${POST_CHANGES[action as keyof typeof POST_CHANGES]}` as const;
    return Object.hasOwn(PLACE_CHANGES, action) ? PLACE_CHANGES[action as keyof typeof PLACE_CHANGES] : null;
  }
  const tool = details.kind === "tool";
  if (action === "workspace_app.reach_requested") return tool ? "toolRequested" : "requested";
  if (action === "workspace_app.reach_declined") return tool ? "toolDeclined" : "declined";
  if (action === "workspace_app.reach_approved") return details.level === "edit" ? "approvedEdit" : "approved";
  if (action === "workspace_app.reach_taken_back") return details.keeps ? "lowered" : "takenBack";
  return null;
}

/** The sites of a browser. Empty for an entry that has none. */
const sitesSaid = (t: TFunction, { details }: AuditRow) =>
  Array.isArray(details.sites)
    ? joinNames(
        details.sites.filter((site) => typeof site === "string"),
        t,
      )
    : "";

const HOST_CHANGES = {
  "workspace_app.reach_requested": "hostRequested",
  "workspace_app.reach_approved": "hostApproved",
  "workspace_app.reach_declined": "hostDeclined",
  "workspace_app.reach_taken_back": "hostTakenBack",
} as const;
/** An agent it gives work to (ADR 0409 §12). */
const AGENT_CHANGES = {
  "workspace_app.reach_requested": "agentRequested",
  "workspace_app.reach_approved": "agentApproved",
  "workspace_app.reach_declined": "agentDeclined",
  "workspace_app.reach_taken_back": "agentTakenBack",
} as const;
/** The sites it may open in a browser on a computer (ADR 0411 §2). */
const BROWSER_CHANGES = {
  "workspace_app.reach_requested": "browserRequested",
  "workspace_app.reach_approved": "browserApproved",
  "workspace_app.reach_declined": "browserDeclined",
  "workspace_app.reach_taken_back": "browserTakenBack",
} as const;
/** Whom it may ask to come to a page of its browser (ADR 0411 §10). */
const PERSON_CHANGES = {
  "workspace_app.reach_requested": "personRequested",
  "workspace_app.reach_approved": "personApproved",
  "workspace_app.reach_declined": "personDeclined",
  "workspace_app.reach_taken_back": "personTakenBack",
} as const;
/** What it may make in the workspace, and what it made there (ADR 0409 §9). */
const MAKES_CHANGES = {
  "workspace_app.reach_requested": "makesRequested",
  "workspace_app.reach_approved": "makesApproved",
  "workspace_app.reach_declined": "makesDeclined",
  "workspace_app.reach_taken_back": "makesTakenBack",
} as const;
const MADE_CHANGES = {
  "workspace_app.made": "created",
  "workspace_app.made_changed": "updated",
  "workspace_app.made_deleted": "deleted",
} as const;
const MADE_AREAS = { files: "artifact", pages: "wiki", tasks: "issue" } as const;
/** An address outside services call it at (ADR 0406 §9). */
const WEBHOOK_REACH = {
  "workspace_app.reach_requested": "webhookRequested",
  "workspace_app.reach_approved": "webhookApproved",
  "workspace_app.reach_declined": "webhookDeclined",
  "workspace_app.reach_taken_back": "webhookTakenBack",
} as const;
const WEBHOOK_CHANGES: Partial<
  Record<string, "retried" | "discarded" | "paused" | "resumed" | "address" | "secretMade" | "secretReplaced">
> = {
  "workspace_app.webhook_calls_retried": "retried",
  "workspace_app.webhook_calls_discarded": "discarded",
  "workspace_app.webhook_paused": "paused",
  "workspace_app.webhook_resumed": "resumed",
  "workspace_app.webhook_address_made": "address",
  "workspace_app.webhook_secret_made": "secretMade",
  "workspace_app.webhook_secret_replaced": "secretReplaced",
};
const SCHEDULE_CHANGES: Partial<Record<string, "paused" | "resumed" | "off" | "on">> = {
  "workspace_app.schedule_paused": "paused",
  "workspace_app.schedule_resumed": "resumed",
  "workspace_app.schedule_switched_off": "off",
  "workspace_app.schedule_switched_on": "on",
};
const LISTENER_CHANGES: Partial<Record<string, "started" | "stopped" | "restarted">> = {
  "workspace_app.listener_started": "started",
  "workspace_app.listener_stopped": "stopped",
  "workspace_app.listener_restarted": "restarted",
};
/** Code of its own that it keeps running (ADR 0407 §2). */
const LISTENER_REACH = {
  "workspace_app.reach_requested": "listenerRequested",
  "workspace_app.reach_approved": "listenerApproved",
  "workspace_app.reach_declined": "listenerDeclined",
  "workspace_app.reach_taken_back": "listenerTakenBack",
} as const;
/** Someone it isn't open to, whom it may notify (ADR 0409 §11). */
const NOTIFY_CHANGES = {
  "workspace_app.reach_requested": "notifyRequested",
  "workspace_app.reach_approved": "notifyApproved",
  "workspace_app.reach_declined": "notifyDeclined",
  "workspace_app.reach_taken_back": "notifyTakenBack",
} as const;

const APP_POSTS = ["posted", "post_edited", "post_deleted"] as const;
const MESSAGE_CHANGES: Partial<Record<string, "paused" | "resumed">> = {
  "workspace_app.messages_paused": "paused",
  "workspace_app.messages_resumed": "resumed",
};
const POST_CHANGES = {
  "workspace_app.reach_requested": "Requested",
  "workspace_app.reach_declined": "Declined",
} as const;
/** A place of the workspace it reads or posts in (ADR 0409 §6, §10). */
const PLACE_CHANGES = {
  "workspace_app.reach_requested": "placeRequested",
  "workspace_app.reach_declined": "placeDeclined",
  "workspace_app.reach_taken_back": "placeTakenBack",
} as const;
const APP_PLACES = ["channel", "folder", "wiki"] as const;
const placeSaid = (name: string | null | undefined, is: string) => name && (is === "channel" ? `#${name}` : name);
/** One file of the Drive that a person shared with an app, or no more. */
const FILE_SHARING = [
  ["artifact.shared_with_app", "shared"],
  ["artifact.taken_from_app", "taken"],
] as const;

const APP_EXECUTION_DECISIONS = ["retried", "cancelled"] as const;
const ACCOUNT_CHANGES = {
  "workspace_app.reach_requested": "accountRequested",
  "workspace_app.reach_approved": "accountApproved",
  "workspace_app.reach_declined": "accountDeclined",
  "workspace_app.reach_taken_back": "accountTakenBack",
} as const;
const APP_ACCOUNTS = [
  ["connected", "connected"],
  ["replaced", "replaced"],
  ["disconnected", "disconnected"],
  ["removed", "removed"],
  // What its code never took of what became of one.
  ["changes_retried", "retried"],
  ["changes_discarded", "discarded"],
] as const;
/** What a person did with an account of their own that an app uses (ADR 0408 §7), or what ended their lending it. */
function ownAccountChange({ action, details }: AuditRow) {
  const away = details.level === "away";
  switch (action) {
    case "workspace_app.own_account_lent":
      return away ? "lentAway" : "lent";
    case "workspace_app.own_account_signed_in":
      return "signedIn";
    case "workspace_app.own_account_renewed":
      return "renewed";
    case "workspace_app.own_account_level_changed":
      return away ? "away" : "inUse";
    case "workspace_app.own_account_host_agreed":
      return "hostAgreed";
    case "workspace_app.own_account_taken_back":
      return OWN_ENDED.find((why) => why === details.why) ?? "takenBack";
    default:
      return null;
  }
}
const OWN_ENDED = ["left", "closed", "reach"] as const;
/** What a person did with an app reading in their name (ADR 0409 §7), or that something else ended it. */
function ownViewChange({ action, details }: AuditRow) {
  if (action === "workspace_app.own_view_taken_back")
    return OWN_ENDED.some((why) => why === details.why) ? "ended" : "takenBack";
  if (action === "workspace_app.own_view_lent" || action === "workspace_app.own_view_level_changed")
    return details.level === "away" ? "away" : "inUse";
  return null;
}
const SIGN_IN_CLIENTS = ["saved", "replaced", "removed"] as const;

/** agentes.chat's own reasons for pausing one app, as the entry says them. */
const APP_PAUSES = ["killed", "outdated", "database", "files", "owner_left", "owner_away"] as const;
const APP_STATES: Partial<
  Record<
    string,
    | "created"
    | "held"
    | "over"
    | "paused"
    | "resumed"
    | "archived"
    | "restored"
    | "deleted"
    | "passed"
    | "computingReached"
    | "computingOver"
  >
> = {
  created: "created",
  paused: "paused",
  resumed: "resumed",
  held: "held",
  released: "over",
  archived: "archived",
  restored: "restored",
  deleted: "deleted",
  passed: "passed",
  computing_reached: "computingReached",
  computing_over: "computingOver",
};

/** What changed of a tool an app offers to agents (ADR 0409): one a new Version changed was taken back by itself. */
function appToolChange({ action, details }: AuditRow) {
  if (action === "workspace_app.tool_offered") return "offered";
  if (action === "workspace_app.tool_withdrawn") return details.reason === "version" ? "changed" : "withdrawn";
  if (action !== "workspace_app.tool_approval_set") return null;
  return (["ask", "app", "never"] as const).find((choice) => choice === details.approval) ?? null;
}

/** A Version of a Workspace app that went live, or an older one again (ADR 0403), and whether new ones do so by themselves. */
function appVersionChange({ action, details: { before, version, on } }: AuditRow) {
  if (action === "workspace_app.goes_live_alone_set") return on ? "aloneOn" : "aloneOff";
  // It came or went as an App package (ADR 0403 §11).
  if (action === "workspace_app.imported") return "imported";
  if (action === "workspace_app.exported") return "exported";
  if (action !== "workspace_app.version_live") return null;
  return typeof before === "number" && typeof version === "number" && version < before ? "back" : "live";
}

/** The Vault's actions (ADR 0144), each with a sentence of its own. */
const VAULT_ACTIONS = [
  "app_removed",
  "item_created",
  "item_changed",
  "item_deleted",
  "items_changed",
  "items_deleted",
  "item_moved",
  "item_used",
  "imported",
  "keys_imported",
  "connection_added",
  "connection_changed",
  "connection_removed",
] as const;

/** A change's action is `area.what_happened`: its last word is the verb ("page_created" → created). */
const VERBS = [
  "created",
  "deleted",
  "updated",
  "changed",
  "connected",
  "disconnected",
  "reconnected",
  "removed",
  "added",
  "started",
  "stopped",
  "paused",
  "renamed",
  "restored",
  "moved",
  "activated",
  "imported",
  "shared",
  "uploaded",
  "requested",
  "delivered",
  "declined",
  "expired",
  "canceled",
  "sent",
  "push",
  "fetch",
  "exec",
  "resent",
  "revoked",
  "archived",
  "shown",
  "copied",
  "used",
] as const;
const AREAS = [
  "routine",
  "wiki",
  "mission",
  "thread",
  "channel",
  "artifact",
  "agent",
  "machine",
  "sandbox",
  "connector",
  "database",
  "mail_account",
  "mail",
  "secret",
  "skill",
  "storage",
  "organization",
  "account",
  "github_app",
  "git",
  "import",
  "webhook",
  "issue",
  "message",
  "run",
  "member",
  "invitation",
  "credential",
  "vault",
] as const;

/** What a call or a change didn't go through with, in the tool's own words (often English): the technical part's. */
export const auditToolSaid = (row: AuditRow) => (notThrough(row) ? auditStr(row.details.reason) : null);

/** A call's title as its approval card says it, in the person's language (the server's is English). */
function auditCallTitle(t: TFunction, row: AuditRow) {
  const title = auditStr(row.details.title);
  if (!title) return null;
  const input = row.details.input;
  const params = input && typeof input === "object" && !Array.isArray(input) ? (input as Record<string, unknown>) : {};
  // The row keeps the connection's label ("GitHub"): its key tells the tool's own name apart from it.
  const label = auditStr(row.details.connector);
  const tool = row.target.id ?? "";
  // The card's title says 24 h, which only an approval sets: not a kept rule or an agent that never asks.
  const [branch, repo] = [auditStr(params.branch), auditStr(params.repo)];
  if (isBranchPush(tool) && !row.details.approvalId && branch && repo) return `${branch} (${repo})`;
  return approvalTitle(t, { tool, title, params, connector: label ? serviceKey(label) : null });
}

/** What the row is about in its own words (the call's title in the person's words, a change's name). */
export const auditHint = (t: TFunction, row: AuditRow) =>
  (row.action === TOOL_CALL ? auditCallTitle(t, row) : auditStr(row.details.title)) ??
  auditStr(row.details.name) ??
  auditStr(row.details.label) ??
  auditStr(row.details.subject) ??
  auditStr(row.details.email);

/** Where it happened: "#geral", "conversa privada". */
export function auditWhere(t: TFunction, row: AuditRow) {
  const c = row.channel;
  if (!c) return null;
  if (c.kind === "dm") return t("audit.where.dm");
  return `#${c.name}`;
}

/** The routine behind a call, by name. */
export const auditRoutine = (row: AuditRow) => auditStr((row.details.routine as { name?: unknown } | undefined)?.name);

/** The person who asked for what an agent or a Workspace app did, where there is one: a call says so in its `behind`. */
export function auditAsker(row: AuditRow): AuditRow["onBehalfOf"] {
  const behind = auditStr(row.details.behind);
  const isAskedOf = row.actor.type === "agent" || row.actor.type === "app";
  return behind === "person" || (!behind && row.action !== TOOL_CALL && isAskedOf) ? row.onBehalfOf : null;
}

/** Who is behind a row: "pedido por Ana", "rotina Resumo", "por conta própria". */
export function auditBehind(t: TFunction, row: AuditRow) {
  const behind = auditStr(row.details.behind);
  const asker = auditAsker(row);
  if (asker) return t("audit.behind.person", { name: asker.name ?? t("audit.removed") });
  if (behind === "routine") {
    const name = auditRoutine(row);
    return name ? t("audit.behind.routine", { name }) : t("audit.behind.routineAny");
  }
  if (behind === "unattended") return t("audit.behind.unattended");
  return null;
}

/** The line under the sentence: about what · who asked · where. A disclosure's: how many items · which days. */
export function auditSubLine(t: TFunction, row: AuditRow, locale?: string) {
  if (row.action === OPERATOR_DISCLOSED) return operatorReviewed(t, row, locale ?? "en") ?? "";
  if (byOperator(row)) return operatorWhy(t, row) ?? "";
  return [auditHint(t, row), auditBehind(t, row), auditWhere(t, row)].filter(Boolean).join(" · ");
}

/**
 * How it ended, as each app draws it: `done` (green), `waiting` (amber), `refused` and `failed` (their own
 * mark), or `neutral` (a person's decision, an expiry).
 */
export type AuditMood = "done" | "waiting" | "refused" | "failed" | "neutral";
/** The mark beside the words (each app has its own icon for it). */
export type AuditMark = "check" | "block" | "clock" | "stop" | "alert" | "waiting";
export interface AuditOutcome {
  mood: AuditMood;
  mark: AuditMark;
  text: string;
}

/**
 * How it ended: a call's outcome (a waiting call says what became of its approval or of the secret it asked
 * for); an approval's decision. Null for the rest.
 */
export function auditOutcome(t: TFunction, row: AuditRow): AuditOutcome | null {
  if (row.action === TOOL_CALL) {
    if (row.outcome === "pending" && row.approval && row.approval.status !== "pending") {
      const s = row.approval.status;
      if (s === "approved") return { mood: "neutral", mark: "check", text: t("audit.outcome.approved") };
      if (s === "refused") return { mood: "refused", mark: "block", text: t("audit.outcome.refusedByPerson") };
      if (s === "expired") return { mood: "neutral", mark: "clock", text: t("audit.outcome.expired") };
      return { mood: "neutral", mark: "stop", text: t("audit.outcome.canceled") };
    }
    if (row.outcome === "pending" && row.secret && row.secret.status !== "pending") {
      const s = row.secret.status;
      if (s === "delivered") return { mood: "neutral", mark: "check", text: t("audit.outcome.delivered") };
      if (s === "declined") return { mood: "refused", mark: "block", text: t("audit.outcome.declined") };
      if (s === "expired") return { mood: "neutral", mark: "clock", text: t("audit.outcome.expired") };
      return { mood: "neutral", mark: "stop", text: t("audit.outcome.canceled") };
    }
    if (row.outcome === "done") return { mood: "done", mark: "check", text: t("audit.outcome.done") };
    if (row.outcome === "failed") return { mood: "failed", mark: "alert", text: t("audit.outcome.failed") };
    if (row.outcome === "refused") return { mood: "refused", mark: "block", text: t("audit.outcome.refused") };
    if (row.outcome === "pending") {
      const text = row.secret ? t("audit.outcome.pendingSecret") : t("audit.outcome.pending");
      return { mood: "waiting", mark: "waiting", text };
    }
    return null;
  }
  if (row.action === "approval.approved") return { mood: "neutral", mark: "check", text: t("audit.outcome.approved") };
  if (row.action === "approval.refused") {
    return { mood: "neutral", mark: "block", text: t("audit.outcome.refusedByPerson") };
  }
  if (row.action === "approval.expired") return { mood: "neutral", mark: "clock", text: t("audit.outcome.expired") };
  return null;
}

/** Which heading the reason gets in the panel ("Por que foi recusado", "O que deu errado"…). */
export const auditReasonKey = (row: AuditRow) =>
  row.outcome === "refused" || row.outcome === "failed" || row.outcome === "pending" ? row.outcome : "other";

/** That heading in words. Null for a disclosure: how many items and which days are no reason, and stand under none. */
export const auditReasonLabel = (t: TFunction, row: AuditRow) =>
  row.action === OPERATOR_DISCLOSED ? null : t(`audit.panel.reason.${auditReasonKey(row)}`);

/** The approval as it stands now: "Aprovado por Ana", "Ainda ninguém respondeu". */
export function auditApprovalText(t: TFunction, a: NonNullable<AuditRow["approval"]>) {
  const who = a.decidedBy?.name ?? t("audit.panel.someone");
  if (a.status === "pending") return t("audit.panel.approvalWaiting");
  if (a.status === "approved") return t("audit.panel.approvalApproved", { name: who });
  if (a.status === "refused") return t("audit.panel.approvalRefused", { name: who });
  if (a.status === "expired") return t("audit.panel.approvalExpired");
  return t("audit.panel.approvalCanceled");
}

/** The secret a call asked for, as it stands now: "Entregue", "Recusado", "Ainda ninguém respondeu". */
export function auditSecretText(t: TFunction, s: NonNullable<AuditRow["secret"]>) {
  if (s.status === "pending") return t("audit.panel.approvalWaiting");
  if (s.status === "delivered") return t("audit.panel.secretDelivered");
  if (s.status === "declined") return t("audit.panel.secretDeclined");
  if (s.status === "expired") return t("audit.panel.approvalExpired");
  return t("audit.panel.approvalCanceled");
}

/** A value the audit kept hidden (a secret-looking field's). */
export const AUDIT_HIDDEN = "***";

/**
 * A change's details worth showing: never an id (`connectionId`, `agentIds`…), nor the call's own fields. None of a
 * disclosure (`action`): the count and the days are all its entry holds, and its panel says them in words.
 */
const HIDDEN_DETAILS = new Set(["kind", "behind", "input", "reason", "refusal", "routine", "cloud"]);
const AN_ID = /(?:^ids?|Ids?|_ids?)$/;
export function auditDetailEntries(details: Record<string, unknown>, action?: string): [string, unknown][] {
  if (action === OPERATOR_DISCLOSED) return [];
  return Object.entries(details).filter(([k, v]) => !HIDDEN_DETAILS.has(k) && !AN_ID.test(k) && v !== null && v !== "");
}

/** A kept value as text (a nested one as JSON). */
export const auditValueText = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v));
