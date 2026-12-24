import { useMuteApp, useTakeBackAppAccount, useWorkspaceAppAccounts, type WorkspaceAppLent } from "@agenteschat/client";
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
  takingLine,
  useLentApps,
} from "@agenteschat/client/lib/workspace-app-lending";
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

/** What one app holds of mine (ADR 0409 §8): my accounts in it, and whether it reaches my devices. `app`: its handle or id. */
export function LentAppScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useLentApps(useOrgId());
  const lent = data?.find(({ app: { id, handle } }) => handle === app || id === app);
  if (lent) return <Lent key={lent.app.id} lent={lent} onRefresh={refetch} />;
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
  lent: { app, archived, muted },
  onRefresh,
}: {
  lent: WorkspaceAppLent;
  onRefresh: () => Promise<unknown>;
}) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const mute = useMuteApp(orgId);
  const accounts = useWorkspaceAppAccounts(orgId, app.id);
  return (
    <SettingsPage
      title={app.name}
      subtitle={t("workspaceApps.lending.open")}
      onRefresh={() => Promise.all([onRefresh(), accounts.refetch()])}
    >
      {archived ? (
        <>
          <Gap />
          <Notice icon="archive" style={styles.notice}>
            {t("workspaceApps.states.archived.title", { name: app.name })}
          </Notice>
        </>
      ) : null}
      <GroupedHeader>{t("workspaceApps.lending.accounts")}</GroupedHeader>
      <Accounts app={app} accounts={accounts} />
      <GroupedHeader>{t("workspaceApps.lending.notices")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={t("workspaceApps.notices.mute")}
          labelLines={0}
          sub={t("workspaceApps.lending.muteLine")}
          subLines={0}
          toggle={muted}
          onPress={() =>
            mute.mutate(
              { id: app.id, muted: !muted },
              { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) },
            )
          }
        />
      </GroupedList>
      {archived ? null : (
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
    </SettingsPage>
  );
}

function Accounts({
  app,
  accounts: { data, error, refetch },
}: {
  app: WorkspaceAppLent["app"];
  accounts: ReturnType<typeof useWorkspaceAppAccounts>;
}) {
  const { t, i18n } = useTranslation();
  /** The one to take back: kept while its sheet leaves. */
  const [taking, setTaking] = useState<{ account: OwnAccount; open: boolean } | null>(null);
  if (!data) return error ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={2} />;
  const rows = ownAccountRows(t, i18n.language, data);
  if (rows.length === 0) return <EmptyState size="inline" title={t("workspaceApps.lending.asksNothing")} />;
  const buttonOf = ({ account: { account }, act }: OwnAccountRow) => {
    if (!act) return {};
    const label = t(act === "change" ? "workspaceApps.accounts.change" : "workspaceApps.accounts.act.reconnect");
    return {
      action: {
        label,
        said: `${label}: ${account}`,
        onPress: () => router.push(act === "change" ? appLendHref(app.id, account) : appAccountHref(app.id, account)),
      },
    };
  };
  return (
    <>
      <GroupedList>
        {rows.map((row) => (
          <GroupedRow
            key={row.account.account}
            label={row.account.account}
            labelLines={0}
            sub={row.lines.join("\n")}
            subLines={0}
            {...buttonOf(row)}
            {...(row.held
              ? {
                  actions: {
                    label: t("connectors.actionsName", { name: row.account.account }),
                    items: [
                      {
                        icon: "trash" as const,
                        label: t("workspaceApps.lending.takeBack"),
                        destructive: true,
                        onPress: () => setTaking({ account: row.account, open: true }),
                      },
                    ],
                  },
                }
              : {})}
          />
        ))}
      </GroupedList>
      {taking ? (
        <TakingBack
          key={taking.account.account}
          app={app}
          account={taking.account}
          open={taking.open}
          onClose={() => setTaking({ ...taking, open: false })}
        />
      ) : null}
    </>
  );
}

/** Before an account is taken back: what stops now and what may remain, on a sheet from the foot (ADR 0409 §8). */
function TakingBack({
  app,
  account,
  open,
  onClose,
}: {
  app: WorkspaceAppLent["app"];
  account: OwnAccount;
  open: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useTakeBackAppAccount(useOrgId(), app.id);
  const takeBack = () =>
    mutate(account.account, {
      onSettled: onClose,
      onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
    });
  return (
    <Sheet open={open} onClose={onClose}>
      <Text variant="title" accessibilityRole="header">
        {t("workspaceApps.lending.taking", { account: account.account, app: app.name })}
      </Text>
      <Text tone="muted">{takingLine(t, app.name, account)}</Text>
      <View style={styles.buttons}>
        <Button
          variant="primary"
          wide
          label={t("workspaceApps.lending.takeBack")}
          disabled={isPending}
          loading={isPending}
          onPress={takeBack}
        />
        <Button
          variant="secondary"
          wide
          label={t("workspaceApps.lending.keep")}
          disabled={isPending}
          onPress={onClose}
        />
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
