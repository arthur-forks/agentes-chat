/**
 * A Version's page opened as a test (ADR 0412 §9), as its host plays it: who is looking, how wide, in which light and
 * language, and the states a page can't reach alone. One for the web and the phone. The page is told none of it: a state is
 * an answer that the host gives in the server's place, and the server hears nothing of it.
 */
import { APP_TEST_LISTENER_MS } from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import { ApiError } from "../api/http";
import type { AppPageAnswer, WorkspaceAppLevel, WorkspaceAppPageTest } from "../api/types";
import { errorText } from "./errors";
import { appAddress } from "./workspace-app-address";
import type { AppPlaying } from "./workspace-app-host";
import type { AppFailure, AppWithPage } from "./workspace-app-page";

/** `as_is`: whatever the test really comes to. */
export const TEST_STATES = ["as_is", "paused", "not_lent", "slow_reads", "failing_reads", "failing_writes"] as const;
export type TestState = (typeof TEST_STATES)[number];
/** Null: as wide as there is room. */
export const TEST_WIDTHS = [null, 1280, 390] as const;

/** What the switches say. Null of the look or the language: the person's own. */
export interface TestPlay {
  level: WorkspaceAppLevel;
  width: (typeof TEST_WIDTHS)[number];
  theme: "light" | "dark" | null;
  language: string | null;
  state: TestState;
}
export const NOTHING_PLAYED: TestPlay = { level: "edit", width: null, theme: null, language: null, state: "as_is" };

/** The states there are to play: an app that asks nothing of people's own is never not lent it. */
export const testStatesOf = (test: Pick<WorkspaceAppPageTest, "lends"> | null | undefined): TestState[] =>
  TEST_STATES.filter((one) => one !== "not_lent" || Boolean(test?.lends));

/** The page as the switches have it: who looks, and that it is Paused, are the host's to say. */
export const asPlayed = <T extends Pick<AppWithPage, "viewer" | "standing">>(
  opened: T,
  { level, state }: Pick<TestPlay, "level" | "state">,
): T => ({
  ...opened,
  viewer: { ...opened.viewer, level },
  standing: state === "paused" ? { ...opened.standing, state: "paused", reason: "person" } : opened.standing,
});

/** Long enough to see what a page shows meanwhile. */
const SLOW_MS = 5_000;
const refused = (error: Omit<AppFailure, "retryable">): AppPageAnswer => ({
  ok: false,
  error: { retryable: false, ...error },
});

/** Answers a page's asking as the switches have it. */
export function testPlaying(
  { level, state }: Pick<TestPlay, "level" | "state">,
  { test, page }: { test?: WorkspaceAppPageTest | null; page: Pick<AppWithPage["page"], "reads"> },
  wait: (ms: number) => Promise<unknown> = (ms) => new Promise((done) => setTimeout(done, ms)),
): AppPlaying {
  const played = { ...(test?.run ? { run: test.run } : {}), level };
  const answer = (isRead: boolean): AppPageAnswer | null => {
    if (state === "paused" && !isRead) return refused({ code: "paused", reason: "person" });
    if (state === "failing_reads" && isRead) return refused({ code: "failed" });
    if (state === "failing_writes" && !isRead) return refused({ code: "failed" });
    if (state !== "not_lent" || !test?.lends) return null;
    const { account } = test.lends;
    return refused(account === null ? { code: "not_lent", reason: "view" } : { code: "not_lent", what: account });
  };
  return {
    key: `${level} ${state}`,
    async call(ask, server) {
      const isRead = page.reads.includes(ask.tool);
      const instead = answer(isRead);
      if (instead) return instead;
      if (state === "slow_reads" && isRead) await wait(SLOW_MS);
      return server({ ...ask, played });
    },
  };
}

/** Why nothing of the test answers any more. `again`: another can be begun on this Version. */
export function testOver(t: TFunction, error: unknown): { line: string; again: boolean } | null {
  if (!error) return null;
  const isOver = error instanceof ApiError && error.code === "workspace_app.test_over";
  return { line: errorText(t, error), again: isOver };
}

/** What the strip over the page says where its accounts are paired. Null: this route is none of theirs. */
export function pairingStrip(
  t: TFunction,
  pairing: WorkspaceAppPageTest["pairing"] | undefined,
  route: string,
  now = Date.now(),
): { line: string; act: "start" | "stop" | null; label: string } | null {
  if (!pairing) return null;
  const at = route.split(/[?#]/)[0]?.replace(/(.)\/+$/, "$1");
  if (!pairing.at.includes(at || "/")) return null;
  const left = pairing.until === null ? 0 : new Date(pairing.until).getTime() - now;
  if (left > 0)
    return {
      line: t("workspaceApps.test.pairing.left", { count: Math.ceil(left / 60_000) }),
      ...{ act: "stop", label: t("workspaceApps.test.pairing.stop") },
    };
  if (pairing.startable || pairing.until !== null)
    return {
      line: t("workspaceApps.test.pairing.ended"),
      act: "start",
      label: t("workspaceApps.test.pairing.start", { count: APP_TEST_LISTENER_MS / 60_000 }),
    };
  return { line: t("workspaceApps.test.pairing.only"), act: null, label: "" };
}

const enc = encodeURIComponent;
/** Where a Version's page opened as a test is in the product. What follows is the app's own route. */
export const appTestPath = (orgId: string, app: string, version: number, route = "/") =>
  `/org/${enc(orgId)}/app-tests/${enc(app)}/${version}${route === "/" ? "" : (appAddress(route) ?? "")}`;
