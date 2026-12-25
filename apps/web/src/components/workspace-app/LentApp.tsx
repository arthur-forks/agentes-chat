import {
  useMuteApp,
  useTakeBackAppAccount,
  useTakeBackAppView,
  useWorkspaceAppAccounts,
  useWorkspaceAppView,
  type WorkspaceAppLent,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  type OwnAccount,
  type OwnAccountRow,
  ownAccountRows,
  ownViewRow,
  THE_VIEW,
  takingLine,
  useLentApps,
} from "@agenteschat/client/lib/workspace-app-lending";
import {
  AppMark,
  Button,
  Card,
  EmptyState,
  Icon,
  Notice,
  PageHeader,
  Section,
  SettingRow,
  SettingRows,
  Switch,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { usePageTitle } from "@/lib/page-title";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { ConnectAccount } from "./ConnectAccount";
import { LendingDialog } from "./Lending";
import { TakeBack } from "./manage/TakeBack";
import { ViewReads } from "./ViewReads";
import "./app-tools.css";

/**
 * What one app holds of mine (ADR 0409 §8): whether it reads in my name and what it read, my accounts in it, and whether it
 * reaches my devices. `app`: its handle.
 */
export function LentAppPage({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useLentApps(org.id);
  const lent = data?.find(({ app: { id, handle } }) => handle === app || id === app);
  usePageTitle([t("workspaceApps.lending.open"), lent?.app.name]);
  return (
    <div className="page page--list">
      <Link to="/org/$orgId/settings/$section" params={{ orgId: org.id, section: "lent" }} className="ac-back">
        <Icon name="chevronLeft" />
        {t("settings.section.lent")}
      </Link>
      {lent ? (
        <Lent key={lent.app.id} lent={lent} />
      ) : data ? (
        <EmptyState size="page" title={t("workspaceApps.states.gone.title")}>
          {t("workspaceApps.states.gone.line")}
        </EmptyState>
      ) : error ? (
        <ErrorState error={error} onRetry={() => void refetch()} />
      ) : (
        <LoadingList count={4} />
      )}
    </div>
  );
}

function Lent({ lent: { app, archived, closed = false, muted } }: { lent: WorkspaceAppLent }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const mute = useMuteApp(org.id);
  return (
    <>
      <PageHeader
        lead={<AppMark color={workspaceAppColor(app.id)} name={app.name} />}
        title={app.name}
        meta={t("workspaceApps.lending.open")}
        actions={
          !archived &&
          !closed && (
            <Button asChild>
              <Link to="/org/$orgId/apps/$app/$" params={{ orgId: org.id, app: app.handle, _splat: "" }}>
                {t("workspaceApps.openApp")}
              </Link>
            </Button>
          )
        }
      />
      {archived && <Notice icon="archiveBox">{t("workspaceApps.states.archived.title", { name: app.name })}</Notice>}
      {closed && <Notice icon="lock">{t("workspaceApps.lending.view.closed")}</Notice>}
      <div className="app-tools">
        {closed ? <ViewReads app={app} asks /> : <Mine app={app} />}
        {!closed && (
          <Section title={t("workspaceApps.lending.notices")}>
            <Card>
              <SettingRows>
                <SettingRow title={t("workspaceApps.notices.mute")} hint={t("workspaceApps.lending.muteLine")}>
                  <Switch
                    checked={muted}
                    onCheckedChange={(on) =>
                      mute.mutate(
                        { id: app.id, muted: on },
                        { onError: (error) => toast.show(errorText(t, error), "error") },
                      )
                    }
                  />
                </SettingRow>
              </SettingRows>
            </Card>
          </Section>
        )}
      </div>
    </>
  );
}

/** What it may read in my name, my accounts in it, and what it read. */
function Mine({ app }: { app: WorkspaceAppLent["app"] }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const accounts = useWorkspaceAppAccounts(org.id, app.id);
  const view = useWorkspaceAppView(org.id, app.id);
  const error = accounts.error ?? view.error;
  if (!accounts.data || !view.data)
    return error ? (
      <ErrorState
        error={error}
        onRetry={() => {
          void accounts.refetch();
          void view.refetch();
        }}
      />
    ) : (
      <LoadingList count={3} avatar={false} />
    );
  const rows = ownAccountRows(t, i18n.language, accounts.data);
  const row = ownViewRow(t, i18n.language, view.data);
  return (
    <>
      {row && <View app={app} row={row} />}
      {rows.length > 0 ? (
        <Accounts app={app} rows={rows} />
      ) : (
        !row && <EmptyState size="inline" title={t("workspaceApps.lending.asksNothing")} />
      )}
      <ViewReads app={app} asks={row !== null} />
    </>
  );
}

const lined = (lines: readonly string[]) =>
  lines.map((line, i) => (
    <Fragment key={line}>
      {i > 0 && <br />}
      {softBreaks(line, "._")}
    </Fragment>
  ));

function View({ app, row }: { app: WorkspaceAppLent["app"]; row: NonNullable<ReturnType<typeof ownViewRow>> }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const takeBack = useTakeBackAppView(org.id, app.id);
  const [open, setOpen] = useState<"change" | "takeBack" | null>(null);
  const close = () => setOpen(null);
  const name = t("workspaceApps.lending.view.name");
  const button = (how: "change" | "takeBack", label: string) => (
    <Button size="sm" aria-label={`${label}: ${name}`} onClick={() => setOpen(how)}>
      {label}
    </Button>
  );
  return (
    <Section title={t("workspaceApps.reach.groups.place")}>
      <Card>
        <SettingRows>
          <SettingRow fit title={name} status={lined(row.lines)}>
            {row.changes && button("change", t("workspaceApps.accounts.change"))}
            {row.held && button("takeBack", t("workspaceApps.lending.takeBack"))}
          </SettingRow>
        </SettingRows>
      </Card>
      {open === "change" && <LendingDialog app={app} only={THE_VIEW} onClose={close} />}
      {open === "takeBack" && (
        <TakeBack
          title={softBreaks(t("workspaceApps.lending.view.taking", { app: app.name }), "._")}
          line={t("workspaceApps.lending.view.takingLine")}
          action={t("workspaceApps.lending.takeBack")}
          leave={t("workspaceApps.lending.keep")}
          pending={takeBack.isPending}
          onConfirm={() =>
            takeBack.mutate(undefined, {
              onSuccess: close,
              onError: (error) => toast.show(errorText(t, error), "error"),
            })
          }
          onClose={close}
        />
      )}
    </Section>
  );
}

type Act = NonNullable<OwnAccountRow["act"]> | "takeBack";
function Accounts({ app, rows }: { app: WorkspaceAppLent["app"]; rows: OwnAccountRow[] }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const takeBack = useTakeBackAppAccount(org.id, app.id);
  const [open, setOpen] = useState<{ account: OwnAccount; how: Act } | null>(null);
  const close = () => setOpen(null);
  const row = ({ account, lines, held, act }: OwnAccountRow) => {
    const name = account.account;
    const button = (how: Act, label: string) => (
      <Button
        size="sm"
        variant={how === "reconnect" || how === "connect" ? "primary" : undefined}
        aria-label={`${label}: ${name}`}
        onClick={() => setOpen({ account, how })}
      >
        {label}
      </Button>
    );
    return (
      <SettingRow key={name} fit title={softBreaks(name, "._")} status={lined(lines)}>
        {act &&
          button(act, t(act === "change" ? "workspaceApps.accounts.change" : `workspaceApps.accounts.act.${act}`))}
        {held && button("takeBack", t("workspaceApps.lending.takeBack"))}
      </SettingRow>
    );
  };
  return (
    <Section title={t("workspaceApps.lending.accounts")}>
      <Card>
        <SettingRows>{rows.map(row)}</SettingRows>
      </Card>
      {open?.how === "change" && <LendingDialog app={app} only={open.account.account} onClose={close} />}
      {(open?.how === "reconnect" || open?.how === "connect") && (
        <ConnectAccount app={app} account={open.account.account} onClose={close} />
      )}
      {open?.how === "takeBack" && (
        <TakeBack
          title={softBreaks(t("workspaceApps.lending.taking", { account: open.account.account, app: app.name }), "._")}
          line={takingLine(t, app.name, open.account)}
          action={t("workspaceApps.lending.takeBack")}
          leave={t("workspaceApps.lending.keep")}
          pending={takeBack.isPending}
          onConfirm={() =>
            takeBack.mutate(open.account.account, {
              onSuccess: close,
              onError: (error) => toast.show(errorText(t, error), "error"),
            })
          }
          onClose={close}
        />
      )}
    </Section>
  );
}
