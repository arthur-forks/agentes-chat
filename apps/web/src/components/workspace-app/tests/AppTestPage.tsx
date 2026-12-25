import { ApiError, useApi, useWorkspaceAppVersion, type WorkspaceAppPage } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { appPath } from "@agenteschat/client/lib/workspace-app-address";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { useWorkspaceAppTest } from "@agenteschat/client/lib/workspace-app-host";
import { appOpenPath, appWithoutPage } from "@agenteschat/client/lib/workspace-app-page";
import {
  appTestPath,
  asPlayed,
  NOTHING_PLAYED,
  pairingStrip,
  type TestPlay,
  testOver,
  testPlaying,
} from "@agenteschat/client/lib/workspace-app-test";
import { AppMark, Button, Chip, EmptyState, Icon } from "@agenteschat/ui";
import { Link, useRouter } from "@tanstack/react-router";
import { type CSSProperties, useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { AppLink } from "@/chat/AppLink";
import { AskAgentButton } from "@/components/AskAgentButton";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { COMPACT_QUERY, DESKTOP_QUERY, useMediaQuery } from "@/components/NavDrawer";
import { useOrg } from "@/components/org-context";
import { useAppRoute } from "@/hooks/useAppRoute";
import { useDirectory } from "@/hooks/useDirectory";
import { useNow } from "@/hooks/useNow";
import { usePageTitle } from "@/lib/page-title";
import { useRealtimeConnection } from "@/realtime/context";
import { AppFrame } from "../AppFrame";
import { AppText } from "../activity/ActivityParts";
import { ConnectOrLend, LendingDialog } from "../Lending";
import { Shell, State } from "../WorkspaceAppPage";
import { Switches, SwitchesDialog } from "./Switches";
import "../workspace-app.css";
import "./tests.css";

/**
 * A Version's page opened as a test (ADR 0412 §9): the page itself, told nothing of it, and around it what the product
 * says and plays. `app`: the app's handle or its id.
 */
export function AppTestPage({ app, version }: { app: string; version: number }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const { history } = useRouter();
  const api = useApi();
  const pages = useRealtimeConnection()?.appPages;
  const test = useWorkspaceAppTest(org.id, app, version, pages);
  const { data: opened, error, changed } = test;
  const pathOf = useCallback((route?: string) => appTestPath(org.id, app, version, route), [org.id, app, version]);
  const { route, go, back } = useAppRoute(pathOf);

  const [play, setPlay] = useState<TestPlay>(NOTHING_PLAYED);
  const desktop = useMediaQuery(DESKTOP_QUERY);
  const compact = useMediaQuery(COMPACT_QUERY);
  /** The person's own say on whether the switches show. Null: beside the page where there is room for both. */
  const [switching, setSwitching] = useState<boolean | null>(null);
  const switches = switching ?? desktop;
  const [connecting, setConnecting] = useState<string | null>(null);
  const [reviewing, setReviewing] = useState<{ only?: string } | null>(null);

  const title = t("workspaceApps.test.title", { version });
  usePageTitle([title, opened?.app.name]);
  const over = testOver(t, opened?.over);
  const page = opened && !over ? opened.page : null;
  const its = opened?.test;
  // What is played is answered by one object while the switches stand as they are.
  const { level, state } = play;
  const playing = useMemo(
    () => (page ? testPlaying({ level, state }, { test: its, page }) : undefined),
    [level, state, its, page],
  );
  const shown = useMemo(
    () => opened && page && asPlayed({ ...opened, page }, { level, state }),
    [opened, page, level, state],
  );
  // What a page asks of the app's accounts is about the app itself: a test has none of its own.
  const itself = opened && { id: its?.of ?? opened.app.id, name: opened.app.name };
  const done = () => {
    setConnecting(null);
    setReviewing(null);
    changed();
  };
  const panel = {
    play,
    onPlay: setPlay,
    test: its,
    onAnew: () => void test.again({ anew: true }),
  };
  const width = compact ? null : play.width;
  // Nothing below is said of a test that didn't open: there is none.
  if (!opened && error)
    return (
      <Shell>
        <Refused error={error} app={app} version={version} onRetry={() => void test.refetch()} />
      </Shell>
    );
  return (
    <Shell
      head={
        <>
          {opened && <AppMark color={workspaceAppColor(its?.of ?? opened.app.id)} name={opened.app.name} size={24} />}
          <div className="app-page__title">
            {opened && <h1 className="app-page__name">{opened.app.name}</h1>}
            <Chip tone="neutral">{over ? t("workspaceApps.test.over.ended") : title}</Chip>
            <span className="app-page__acts ac-acts">
              <Button size="sm" asChild>
                <Link to="/org/$orgId/app-versions/$app/$version" params={{ orgId: org.id, app, version }}>
                  {t("workspaceApps.versions.see")}
                </Link>
              </Button>
              {page && (
                <Button size="sm" icon="settings" aria-expanded={switches} onClick={() => setSwitching(!switches)}>
                  {t("workspaceApps.test.shown")}
                </Button>
              )}
            </span>
          </div>
        </>
      }
    >
      <div className="app-page__strip ac-actline" role="status">
        <span className="ac-iconline">
          <Icon name={over ? "stop" : "info"} size={16} />
          <span>
            {over ? t("workspaceApps.test.over.said", { version }) : t("workspaceApps.test.line", { version })}
          </span>
        </span>
        <Button variant="link" asChild>
          <Link to="/org/$orgId/app-test-runs/$app" params={{ orgId: org.id, app }} search={{ version }}>
            {t("workspaceApps.test.seeRuns")}
          </Link>
        </Button>
      </div>
      {page && opened && <Pairing test={test} id={opened.app.id} route={route} />}
      {!opened ? (
        <div className="app-page__wait">
          <LoadingPage />
        </div>
      ) : over ? (
        <State
          title={t("workspaceApps.test.over.title")}
          line={over.line}
          actions={
            over.again && (
              <Button loading={test.isFetching} onClick={() => void test.again({ anew: false })}>
                {t("workspaceApps.test.over.open")}
              </Button>
            )
          }
        />
      ) : shown && playing ? (
        <div className="app-test">
          <div className="app-test__room" style={{ "--app-test-w": width ? `${width}px` : "100%" } as CSSProperties}>
            <AppFrame
              // Another language is another document: the kit's words are written into it.
              key={`${opened.app.id} ${its?.run} ${play.language}`}
              opened={shown}
              pages={pages}
              onRefused={test.refused}
              route={route}
              go={go}
              back={back}
              onOpen={(kind, id) => void appOpenPath(api, org.id, kind, id).then((path) => path && history.push(path))}
              onConnect={setConnecting}
              onReview={(only) => setReviewing({ only })}
              playing={playing}
              shown={play}
              broken={(why, retry) => (
                <Broken app={app} name={opened.app.name} version={version} why={why} onRetry={retry} />
              )}
            />
          </div>
          {switches && desktop && (
            <aside className="app-test__side" aria-label={t("workspaceApps.test.shown")}>
              <Switches {...panel} />
            </aside>
          )}
        </div>
      ) : (
        <Without opened={opened} workspace={org.name} locale={i18n.language} />
      )}
      {switches && !desktop && page && (
        <SwitchesDialog {...panel} narrow={compact} onClose={() => setSwitching(false)} />
      )}
      {itself && connecting && <ConnectOrLend app={itself} account={connecting} onClose={done} />}
      {itself && reviewing && <LendingDialog app={itself} only={reviewing.only} onClose={done} />}
    </Shell>
  );
}

function Without({ opened, ...here }: { opened: WorkspaceAppPage; workspace: string; locale: string }) {
  const { t } = useTranslation();
  const why = appWithoutPage(t, { opened, ...here });
  return why && <State {...why} />;
}

/** Why it didn't open. A Version that is live has no test: its page is the app itself. */
function Refused({
  error,
  app,
  version,
  onRetry,
}: {
  error: unknown;
  app: string;
  version: number;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const code = error instanceof ApiError ? error.code : null;
  if (code === "workspace_app.is_live")
    return (
      <State
        title={t("errors.workspaceApps.isLive", { version })}
        actions={
          <Button asChild>
            <AppLink path={appPath(org.id, app)}>{t("notifications.open")}</AppLink>
          </Button>
        }
      />
    );
  const why = code === "workspace_app.not_editor" ? null : appWithoutPage(t, { error });
  if (why) return <State {...why} />;
  if (code === "workspace_app.not_editor") return <State lock title={errorText(t, error)} />;
  return (
    <div className="app-page__state">
      <ErrorState error={error} onRetry={onRetry} />
    </div>
  );
}

/** Where a person pairs a phone number with the app: whose the number is, for how long, and its end (ADR 0407 §9). */
function Pairing({
  test: { data, pair, pairing, pairingFailed },
  id,
  route,
}: {
  test: ReturnType<typeof useWorkspaceAppTest>;
  id: string;
  route: string;
}) {
  const { t } = useTranslation();
  const its = data?.test?.pairing;
  const now = useNow(its?.until ? 1000 : false);
  const strip = pairingStrip(t, its, route, now);
  if (!strip) return null;
  const { line, act, label } = strip;
  return (
    <div className="app-page__strip ac-actline" role="status">
      <span className="ac-iconline">
        <Icon name="phone" size={16} />
        <span>{pairingFailed ? errorText(t, pairingFailed) : line}</span>
      </span>
      {act && (
        <Button variant="link" loading={pairing} onClick={() => pair({ test: id, act })}>
          {label}
        </Button>
      )}
    </div>
  );
}

/** The page's code broke before it drew anything: how it broke, for whoever builds the app, and the way to ask them. */
function Broken({
  app,
  name,
  version,
  why,
  onRetry,
}: {
  app: string;
  name: string;
  version: number;
  why: string | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data } = useWorkspaceAppVersion(org.id, app, version, {});
  const { agents } = useDirectory(org.id);
  const builder = agents.find(({ id }) => id === data?.version.by.agent?.id);
  return (
    <div className="app-page__state">
      <div className="app-test__broke">
        <EmptyState
          size="panel"
          icon="alert"
          title={t("workspaceApps.states.failed.title", { name })}
          actions={
            <>
              {builder && (
                <AskAgentButton
                  agent={builder}
                  variant="primary"
                  label={t("workspaceApps.test.askBuilder", { name: builder.name })}
                  draft={t("workspaceApps.test.askDraft", { version, app: name, error: why ?? "" }).trim()}
                />
              )}
              <Button onClick={onRetry}>{t("common.retry")}</Button>
            </>
          }
        >
          {!why && t("workspaceApps.states.failed.line")}
        </EmptyState>
        {why && <AppText text={why} label={t("workspaceApps.states.failed.title", { name })} />}
      </div>
    </div>
  );
}
