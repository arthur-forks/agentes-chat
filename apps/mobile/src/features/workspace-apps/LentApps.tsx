import {
  keys,
  useMuteApp,
  useTakeBackAppAccount,
  useTakeBackAppView,
  useWorkspaceAppAccounts,
  useWorkspaceAppView,
  type WorkspaceAppAccount,
  type WorkspaceAppLent,
  type WorkspaceAppView,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  holdsLine,
  LENT_FILTERS,
  type LentFilter,
  lentList,
  needsMe,
  type OwnAccount,
  type OwnAccountRow,
  ownAccountRows,
  ownViewRow,
  THE_VIEW,
  takingLine,
  useLentApps,
} from "@agenteschat/client/lib/workspace-app-lending";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  AppMark,
  Button,
  EmptyState,
  Filters,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Notice,
  ROW_TILE,
  SCREEN_X,
  SearchField,
  Sheet,
  SkeletonList,
  Text,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appAccountHref, appLendHref, appPageHref, lentAppHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed, NoResults } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { ViewReads } from "./ViewReads";

/** Você › Workspace apps (ADR 0409 §8), as the web's tab: what each app holds of mine, each opening its own page. */
export function LentAppsScreen() {
  const { t } = useTranslation();
  const { data, error, refetch } = useLentApps(useOrgId());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<LentFilter | null>(null);
  const found = data && lentList(data, { query, filters: filter ? [filter] : [] });
  const asked = query.trim();
  return (
    <SettingsPage title={t("settings.section.lent")} onRefresh={refetch}>
      {!data || !found ? (
        error ? (
          <LoadFailed onRetry={() => void refetch()} />
        ) : (
          <SkeletonList rows={4} />
        )
      ) : data.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.none.title")} subtitle={t("workspaceApps.none.line")} />
      ) : (
        <>
          {data.length > 1 ? (
            <>
              <Gap />
              <SearchField
                value={query}
                onChangeText={setQuery}
                placeholder={t("workspaceApps.lending.search")}
                accessibilityLabel={t("workspaceApps.lending.search")}
              />
              <Gap />
              <View style={styles.bleed}>
                <Filters
                  items={[
                    { key: "", label: t("notifications.filter.all") },
                    ...LENT_FILTERS.map((key) => ({
                      key,
                      label: t(key === "muted" ? "workspaceApps.notices.muted" : "workspaceApps.lending.holding"),
                    })),
                  ]}
                  value={filter ?? ""}
                  onChange={(key) => setFilter(LENT_FILTERS.find((one) => one === key) ?? null)}
                />
              </View>
            </>
          ) : null}
          <Gap />
          {found.length > 0 ? (
            <GroupedList>
              {found.map((one) => (
                <LentRow key={one.app.id} one={one} />
              ))}
            </GroupedList>
          ) : (
            <NoResults
              title={asked && !filter ? t("common.noMatch", { q: asked }) : t("workspaceApps.lending.none")}
              label={t("filters.clearAll")}
              onPress={() => {
                setQuery("");
                setFilter(null);
              }}
            />
          )}
        </>
      )}
    </SettingsPage>
  );
}

function LentRow({ one }: { one: WorkspaceAppLent }) {
  const { t } = useTranslation();
  const { app, archived, muted } = one;
  const holds = holdsLine(t, one);
  const stands = archived ? t("workspaceApps.archived") : muted ? t("workspaceApps.notices.muted") : null;
  return (
    <GroupedRow
      leading={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={ROW_TILE} />}
      label={app.name}
      labelLines={0}
      {...(needsMe(one)
        ? { sub: t("workspaceApps.lending.needs"), subTone: "amber", belowText: holds }
        : { sub: holds, ...(stands ? { belowText: stands } : {}) })}
      subLines={0}
      chevron
      onPress={() => router.push(lentAppHref(app.handle))}
    />
  );
}

/**
 * What one app holds of mine (ADR 0409 §8): whether it reads in my name, my accounts in it, whether it reaches my
 * devices, and what it read. `app`: its handle or id.
 */
export function LentAppScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useLentApps(useOrgId());
  const lent = data?.find(({ app: { id, handle } }) => handle === app || id === app);
  if (lent) return <Lent key={lent.app.id} lent={lent} refetch={refetch} />;
  return (
    <SettingsPage title={t("workspaceApps.lending.open")}>
      {data ? (
        <EmptyState
          size="inline"
          title={t("workspaceApps.states.gone.title")}
          subtitle={t("workspaceApps.states.gone.line")}
        />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
    </SettingsPage>
  );
}

function Lent({
  lent: { app, archived, closed = false, muted },
  refetch,
}: {
  lent: WorkspaceAppLent;
  refetch: () => Promise<unknown>;
}) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  // One that is closed to me says nothing of itself any more, and holds nothing of mine.
  const accounts = useWorkspaceAppAccounts(orgId, app.id, !closed);
  const view = useWorkspaceAppView(orgId, app.id, !closed);
  const qc = useQueryClient();
  const refresh = () =>
    Promise.all([
      refetch(),
      // Under the view, what was read through it.
      qc.invalidateQueries({ queryKey: keys.workspaceAppView(orgId, app.id) }),
      ...(closed ? [] : [accounts.refetch()]),
    ]);
  return (
    <SettingsPage title={app.name} subtitle={t("workspaceApps.lending.open")} onRefresh={refresh}>
      {archived ? (
        <>
          <Gap />
          <Notice icon="archive" style={styles.notice}>
            {t("workspaceApps.states.archived.title", { name: app.name })}
          </Notice>
        </>
      ) : null}
      {closed ? (
        <>
          <Gap />
          <Notice icon="lock" style={styles.notice}>
            {t("workspaceApps.lending.view.closed")}
          </Notice>
          <ViewReads app={app} asks />
        </>
      ) : accounts.data && view.data ? (
        <Mine app={app} accounts={accounts.data} view={view.data} />
      ) : accounts.error || view.error ? (
        <LoadFailed onRetry={() => void refresh()} />
      ) : (
        <SkeletonList rows={3} />
      )}
      {closed ? null : <Notices id={app.id} muted={muted} />}
      {archived || closed ? null : (
        <>
          <Gap />
          <GroupedList>
            <GroupedRow
              label={t("workspaceApps.openApp")}
              chevron
              onPress={() => router.push(appPageHref(app.handle))}
            />
          </GroupedList>
        </>
      )}
      {!closed && view.data ? <ViewReads app={app} asks={ownViewRow(t, i18n.language, view.data) !== null} /> : null}
    </SettingsPage>
  );
}

/** Whether its words reach my devices. */
function Notices({ id, muted }: { id: string; muted: boolean }) {
  const { t } = useTranslation();
  const toast = useToast();
  const mute = useMuteApp(useOrgId());
  return (
    <>
      <GroupedHeader>{t("workspaceApps.lending.notices")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={t("workspaceApps.notices.mute")}
          labelLines={0}
          sub={t("workspaceApps.lending.muteLine")}
          subLines={0}
          toggle={muted}
          onPress={() =>
            mute.mutate({ id, muted: !muted }, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) })
          }
        />
      </GroupedList>
    </>
  );
}

type App = WorkspaceAppLent["app"];

/** What it may read in my name, and my accounts in it: each changed from its row and taken back from its menu. */
function Mine({ app, accounts, view }: { app: App; accounts: WorkspaceAppAccount[]; view: WorkspaceAppView }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const account = useTakeBackAppAccount(orgId, app.id);
  const lent = useTakeBackAppView(orgId, app.id);
  const takesAccount = (name: string) => () => account.mutateAsync(name);
  /** What is taken back: kept while its sheet leaves. */
  const [taking, setTaking] = useState<{ what: Taking; open: boolean } | null>(null);
  const rows = ownAccountRows(t, i18n.language, accounts);
  const row = ownViewRow(t, i18n.language, view);
  if (!row && rows.length === 0) return <EmptyState size="inline" title={t("workspaceApps.lending.asksNothing")} />;
  const button = (label: string, name: string, onPress: () => void) => ({
    action: { label, said: `${label}: ${name}`, onPress },
  });
  const menu = (name: string, what: Taking) => ({
    actions: {
      label: t("connectors.actionsName", { name }),
      items: [
        {
          icon: "trash" as const,
          label: t("workspaceApps.lending.takeBack"),
          destructive: true,
          onPress: () => setTaking({ what, open: true }),
        },
      ],
    },
  });
  const viewName = t("workspaceApps.lending.view.name");
  const change = t("workspaceApps.accounts.change");
  const accountButton = ({ account: { account }, act }: OwnAccountRow) =>
    act
      ? button(act === "change" ? change : t(`workspaceApps.accounts.act.${act}`), account, () =>
          router.push(act === "change" ? appLendHref(app.id, account) : appAccountHref(app.id, account)),
        )
      : {};
  return (
    <>
      {row ? (
        <>
          <GroupedHeader>{t("workspaceApps.reach.groups.place")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              label={viewName}
              labelLines={0}
              sub={row.lines.join("\n")}
              subLines={0}
              {...(row.changes ? button(change, viewName, () => router.push(appLendHref(app.id, THE_VIEW))) : {})}
              {...(row.held ? menu(viewName, null) : {})}
            />
          </GroupedList>
        </>
      ) : null}
      {rows.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.lending.accounts")}</GroupedHeader>
          <GroupedList>
            {rows.map((one) => (
              <GroupedRow
                key={one.account.account}
                label={one.account.account}
                labelLines={0}
                sub={one.lines.join("\n")}
                subLines={0}
                {...accountButton(one)}
                {...(one.held ? menu(one.account.account, one.account) : {})}
              />
            ))}
          </GroupedList>
        </>
      ) : null}
      {taking ? (
        <TakingBack
          key={taking.what?.account ?? THE_VIEW}
          app={app}
          what={taking.what}
          open={taking.open}
          takes={taking.what ? takesAccount(taking.what.account) : () => lent.mutateAsync()}
          pending={account.isPending || lent.isPending}
          onClose={() => setTaking({ ...taking, open: false })}
        />
      ) : null}
    </>
  );
}

/** An account of mine, or null: what I can see. */
type Taking = OwnAccount | null;

/** Before something of mine is taken back: what stops now and what may remain, on a sheet from the foot (ADR 0409 §8). */
function TakingBack({
  app,
  what,
  open,
  takes,
  pending,
  onClose,
}: {
  app: App;
  what: Taking;
  open: boolean;
  takes: () => Promise<unknown>;
  pending: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const takeBack = () =>
    void takes()
      .catch((error) => toast({ title: errorText(t, error), icon: "x" }))
      .finally(onClose);
  return (
    <Sheet open={open} onClose={onClose}>
      <Text variant="title" accessibilityRole="header">
        {what
          ? t("workspaceApps.lending.taking", { account: what.account, app: app.name })
          : t("workspaceApps.lending.view.taking", { app: app.name })}
      </Text>
      <Text tone="muted">{what ? takingLine(t, app.name, what) : t("workspaceApps.lending.view.takingLine")}</Text>
      <View style={styles.buttons}>
        <Button
          variant="primary"
          wide
          label={t("workspaceApps.lending.takeBack")}
          disabled={pending}
          loading={pending}
          onPress={takeBack}
        />
        <Button variant="secondary" wide label={t("workspaceApps.lending.keep")} disabled={pending} onPress={onClose} />
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  // The chips scroll to the screen's edges, over the page's own sides.
  bleed: { marginHorizontal: -SCREEN_X },
  buttons: { gap: SPACE[2], paddingTop: SPACE[2] },
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
});
