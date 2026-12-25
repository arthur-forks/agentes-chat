import { useMuteApp, useTakeBackAppAccount, useWorkspaceAppAccounts, type WorkspaceAppLent } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  type OwnAccount,
  type OwnAccountRow,
  ownAccountRows,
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
import "./app-tools.css";

/** What one app holds of mine (ADR 0409 §8): my accounts in it, and whether it reaches my devices. `app`: its handle. */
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

function Lent({ lent: { app, archived, muted } }: { lent: WorkspaceAppLent }) {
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
          !archived && (
            <Button asChild>
              <Link to="/org/$orgId/apps/$app/$" params={{ orgId: org.id, app: app.handle, _splat: "" }}>
                {t("workspaceApps.openApp")}
              </Link>
            </Button>
          )
        }
      />
      {archived && <Notice icon="archiveBox">{t("workspaceApps.states.archived.title", { name: app.name })}</Notice>}
      <div className="app-tools">
        <Accounts app={app} />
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
      </div>
    </>
  );
}

type Act = NonNullable<OwnAccountRow["act"]> | "takeBack";
function Accounts({ app }: { app: WorkspaceAppLent["app"] }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { data, error, refetch } = useWorkspaceAppAccounts(org.id, app.id);
  const takeBack = useTakeBackAppAccount(org.id, app.id);
  const [open, setOpen] = useState<{ account: OwnAccount; how: Act } | null>(null);
  const close = () => setOpen(null);
  const rows = data && ownAccountRows(t, i18n.language, data);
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
      <SettingRow
        key={name}
        fit
        title={softBreaks(name, "._")}
        status={lines.map((line, i) => (
          <Fragment key={line}>
            {i > 0 && <br />}
            {softBreaks(line, "._")}
          </Fragment>
        ))}
      >
        {act &&
          button(act, t(act === "change" ? "workspaceApps.accounts.change" : `workspaceApps.accounts.act.${act}`))}
        {held && button("takeBack", t("workspaceApps.lending.takeBack"))}
      </SettingRow>
    );
  };
  return (
    <Section title={t("workspaceApps.lending.accounts")}>
      {!rows ? (
        error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <LoadingList count={2} avatar={false} />
        )
      ) : rows.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.lending.asksNothing")} />
      ) : (
        <Card>
          <SettingRows>{rows.map(row)}</SettingRows>
        </Card>
      )}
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
