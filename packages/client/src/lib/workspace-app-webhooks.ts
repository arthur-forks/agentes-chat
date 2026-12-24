/**
 * An app's webhooks, the addresses outside services call it at, as a person reads and decides on them (ADR 0406 §9, §10):
 * what one asks for, its row among what the app reaches, and its own page. One for the web and the phone. An address and a
 * secret are shown on a press, and are in no cache (`useWebhookSecrets`).
 */
import type { TFunction } from "i18next";
import type {
  WorkspaceAppAccess,
  WorkspaceAppHaltedCalls,
  WorkspaceAppReachPiece,
  WorkspaceAppWebhook,
  WorkspaceAppWebhookCall,
} from "../api/types";
import { formatBytes } from "./files";
import { formatFullDate, formatInt, joinNames, upcomingAt, whenAt } from "./format";
import { failureLine } from "./workspace-app-activity";

type WebhookPiece = Extract<WorkspaceAppReachPiece, { kind: "webhook" }>;

/**
 * What a person has to know before they let a webhook be called: with what, who checks the caller, and that a `GET` runs
 * code for whoever has the address, for no service signs one. Of one they let be called already, what is new.
 */
export function webhookNotes(
  t: TFunction,
  { methods, unsigned, adds }: Pick<WebhookPiece, "methods" | "adds"> & { unsigned?: boolean },
): string[] {
  const said = adds?.methods ?? methods;
  return [
    ...(said.length > 0
      ? [t(`workspaceApps.reach.${adds ? "webhookMoreMethods" : "webhookMethods"}`, { methods: joinNames(said, t) })]
      : []),
    ...(unsigned
      ? [t("workspaceApps.webhooks.check.none")]
      : [
          t("workspaceApps.reach.webhookSigned"),
          ...(said.includes("GET") ? [t("workspaceApps.webhooks.check.get")] : []),
        ]),
  ];
}

type Access = Pick<WorkspaceAppAccess, "webhooks" | "webhooksMissing">;

/** What its live Version has and nobody approves any more: whether that is asked for again by now. Null: it isn't so. */
export const missingWebhook = ({ webhooksMissing = [] }: Access, webhook: string) =>
  webhooksMissing.find((one) => one.webhook === webhook) ?? null;

/** An app's webhooks among what it reaches, each a row that opens its page. What a person has to look at comes first. */
export function webhookRows(t: TFunction, access: Access) {
  const { webhooks = [], webhooksMissing = [] } = access;
  const listed = webhooks.map((one) => {
    const missing = missingWebhook(access, one.webhook);
    const paused = one.approvedAt !== null && one.pausedAt !== null;
    return {
      webhook: one.webhook,
      state: missing?.asked ? ("asked" as const) : paused ? ("paused" as const) : null,
      first: one.halted > 0 || paused || missing !== null,
      lines: [
        ...(one.halted > 0 ? [t("workspaceApps.webhooks.halted", { count: one.halted })] : []),
        ...(one.approvedAt === null
          ? [t(`workspaceApps.webhooks.${missing ? "missing" : "gone"}`)]
          : [
              t("workspaceApps.webhooks.methods", { methods: joinNames(one.methods, t) }),
              ...(one.unsigned ? [t("workspaceApps.webhooks.check.none")] : []),
              ...(one.used ? [] : [t("workspaceApps.webhooks.unused")]),
            ]),
      ],
    };
  });
  const others = webhooksMissing
    .filter(({ webhook }) => !webhooks.some((one) => one.webhook === webhook))
    .map(({ webhook, asked }) => ({
      webhook,
      state: asked ? ("asked" as const) : null,
      first: true,
      lines: [t("workspaceApps.webhooks.missing")],
    }));
  const rows = [...others, ...listed];
  return [...rows.filter(({ first }) => first), ...rows.filter(({ first }) => !first)];
}

/* Its own page. */

/** Over it: why its calls are kept or turned away. `resumes`: a person may have it go on. Null: it takes calls. */
export function webhookStands(t: TFunction, hook: WorkspaceAppWebhook): { text: string; resumes: boolean } | null {
  const { app, standing, approvedAt, declared, pausedAt } = hook;
  const said = (key: "stands.appArchived" | "gone" | "unused" | "stands.appPaused") => ({
    text: t(`workspaceApps.webhooks.${key}`, { app: app.name }),
    resumes: false,
  });
  if (standing.state === "archived") return said("stands.appArchived");
  if (!approvedAt) return said("gone");
  if (!declared) return said("unused");
  if (pausedAt) return { text: t("workspaceApps.webhooks.stands.paused"), resumes: true };
  return standing.state === "paused" ? said("stands.appPaused") : null;
}

/**
 * What a person may do on its page: `opens`: read its address and give it another, `retries`: have Halted calls handled
 * again, which takes a live Version that has it, `discards`: drop them.
 */
export function webhookActs({ standing, approvedAt, declared }: WorkspaceAppWebhook) {
  const works = standing.state !== "archived";
  const opens = works && approvedAt !== null;
  return { opens, retries: opens && declared !== null, discards: works };
}

/** How a call is checked, line by line: `value` beside its title, or `lines` under it. */
export function webhookFacts(
  t: TFunction,
  locale: string,
  { declared }: Pick<WorkspaceAppWebhook, "declared">,
): { key: string; title: string; value?: string; lines?: string[] }[] {
  if (!declared) return [];
  const { methods, check, deliveryId, maxBytes } = declared;
  const caller = ({ hmac: "hmac", "standard-webhooks": "standard", none: "none" } as const)[check.kind];
  const title = (key: "signed" | "secret" | "takes" | "size" | "repeats") => ({
    key,
    title: t(`workspaceApps.webhooks.check.${key}`),
  });
  return [
    {
      ...title("signed"),
      lines: [
        t(`workspaceApps.webhooks.check.${caller}`, { header: check.header ?? "" }),
        ...(caller !== "none" && methods.includes("GET") ? [t("workspaceApps.webhooks.check.get")] : []),
      ],
    },
    ...(check.account
      ? [
          {
            ...title("secret"),
            lines: [t("workspaceApps.webhooks.check.account", { account: check.account, field: check.field ?? "" })],
          },
        ]
      : []),
    { ...title("takes"), value: joinNames(methods, t) },
    { ...title("size"), value: formatBytes(locale, maxBytes) },
    {
      ...title("repeats"),
      lines: [
        deliveryId
          ? t("workspaceApps.webhooks.check.repeatsBy", { header: deliveryId })
          : t("workspaceApps.webhooks.check.repeatsNone"),
      ],
    },
  ];
}

/** The secret agentes.chat makes for it, where it is the one who does: since when there is one, and what its button does. */
export function madeSecret(t: TFunction, locale: string, { declared }: Pick<WorkspaceAppWebhook, "declared">) {
  const made = declared?.check.made;
  if (!made) return null;
  return made.at
    ? {
        text: t("workspaceApps.webhooks.check.made", { when: whenAt(t, locale, made.at) }),
        act: t("workspaceApps.webhooks.check.replace"),
        /** Replacing one asks first: what the service signs with it is turned away from then on. */
        asks: true,
      }
    : { text: t("workspaceApps.webhooks.check.notMade"), act: t("workspaceApps.webhooks.check.make"), asks: false };
}

const HALTED = ["failed", "not_declared", "restored", "taken_back"] as const;
function haltedText(t: TFunction, { why, failure }: Pick<WorkspaceAppHaltedCalls, "why" | "failure">) {
  const known = HALTED.find((one) => one === why) ?? "failed";
  return known === "failed" ? failureLine(t, failure) : t(`workspaceApps.webhooks.waits.why.${known}`);
}

/** Its Halted calls, those that failed alike in one row: what went wrong, how many, and when they came. */
export const haltedRows = (t: TFunction, locale: string, { halted }: Pick<WorkspaceAppWebhook, "halted">) =>
  halted.groups.map((group) => {
    const [first, last] = [whenAt(t, locale, group.first), whenAt(t, locale, group.last)];
    return {
      what: group.what,
      count: group.count,
      title: haltedText(t, group),
      line: [
        t("workspaceApps.webhooks.waits.count", { count: group.count }),
        first === last ? last : t("workspaceApps.webhooks.waits.between", { first, last }),
      ].join(" · "),
    };
  });

/** Whether more of them are Halted than its groups name. */
export const hasMoreHalted = ({ halted }: Pick<WorkspaceAppWebhook, "halted">) =>
  halted.groups.reduce((sum, { count }) => sum + count, 0) < halted.count;

const STATES = {
  kept: "neutral",
  answering: "neutral",
  handled: "success",
  answered: "success",
  unanswered: "danger",
  halted: "danger",
  discarded: "neutral",
  refused: "warning",
  repeat: "neutral",
} as const;
type CallTone = (typeof STATES)[keyof typeof STATES];
const REFUSED = ["method", "too_large", "rate", "signature", "no_secret", "full", "busy", "paused", "away"] as const;

/** Whether errors of its calls are left out of what is on its page, for they are for whoever is in the app's audience. */
export const callErrorsLeftOut = (
  { readsAll, halted }: Pick<WorkspaceAppWebhook, "readsAll" | "halted">,
  calls: readonly WorkspaceAppWebhookCall[] = [],
) => !readsAll && (halted.count > 0 || calls.some(({ failure }) => failure !== null));

/** Why a call came to what it did. Null: nothing went wrong. */
function callWhy(t: TFunction, { state, why, failure, attempts }: WorkspaceAppWebhookCall): string | null {
  if (state === "refused") {
    const known = REFUSED.find((one) => one === why);
    return known ? t(`workspaceApps.webhooks.calls.why.${known}`) : null;
  }
  if (state === "halted" || state === "discarded") return why ? haltedText(t, { why, failure }) : null;
  return failure && (state === "unanswered" || (state === "kept" && attempts > 0)) ? failureLine(t, failure) : null;
}

/** A line of the record: when and how it came, what became of it, and one line of why. Never what it brought. */
export function callRow(t: TFunction, locale: string, call: WorkspaceAppWebhookCall, now = new Date()) {
  const { state, method, status, times, bytes, ms, attempts, receivedAt, dueAt } = call;
  const known = Object.hasOwn(STATES, state) ? (state as keyof typeof STATES) : null;
  const waits = state === "kept" && attempts > 0 && dueAt !== null && new Date(dueAt) > now;
  return {
    id: call.id,
    when: whenAt(t, locale, receivedAt, now),
    /** To the minute, for whoever points at `when`. */
    at: formatFullDate(locale, receivedAt),
    /** A state of a newer server's is left out. */
    state: known && t(`workspaceApps.webhooks.calls.state.${known}`),
    tone: (known ? STATES[known] : "neutral") as CallTone,
    facts: [
      method === "other" ? "" : method,
      t("workspaceApps.webhooks.calls.said", { status }),
      times > 1 ? t("workspaceApps.webhooks.calls.times", { count: times }) : "",
      bytes > 0 ? formatBytes(locale, bytes) : "",
      ms === null ? "" : `${formatInt(locale, ms)} ms`,
      attempts > 0 ? t("workspaceApps.webhooks.calls.attempts", { count: attempts }) : "",
      waits ? t("workspaceApps.webhooks.calls.next", { when: upcomingAt(t, locale, dueAt, now) }) : "",
    ]
      .filter(Boolean)
      .join(" · "),
    why: callWhy(t, call),
  };
}
