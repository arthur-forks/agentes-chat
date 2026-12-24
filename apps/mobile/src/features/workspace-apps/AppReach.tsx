import {
  type ManagedWorkspaceApp,
  useChangeAppAccess,
  useRoles,
  useWorkspaceAppAccess,
  type WorkspaceAppAccess,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AudienceRow, audienceRows, folded, missingHosts } from "@agenteschat/client/lib/workspace-app-manage";
import { accessText, outsideRows, sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  Button,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Icon,
  RoleMark,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appAccessHref, appManageHref, appRequestHref } from "../links/logic";
import { confirmAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { useReachNames } from "./AppRequest";

/**
 * What an app reaches (ADR 0401 §3), as the web's tab: a group for each kind, each piece taken back from its row once a
 * person says so. A kind that is written later has its group here, in the web's order (`ReachTab.tsx`).
 */
export function AppReach({ app, archived }: { app: ManagedWorkspaceApp; archived: boolean }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useWorkspaceAppAccess(useOrgId(), app.id);
  if (!data) return error ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={5} />;
  const { count, offered } = data.tools;
  return (
    <>
      <OutsideHosts access={data} archived={archived} />
      <WhoCanUse access={data} archived={archived} />
      <NotifiedBeyond access={data} />
      <GroupedHeader>{t("workspaceApps.reach.groups.tool")}</GroupedHeader>
      <GroupedList>
        {count > 0 ? (
          <GroupedRow
            label={t("workspaceApps.tools.offeredOf", { offered, total: count })}
            labelLines={0}
            chevron
            onPress={() => router.push(appManageHref(app.handle, "tools"))}
          />
        ) : (
          <GroupedRow label={t("workspaceApps.tools.none")} labelLines={0} />
        )}
      </GroupedList>
    </>
  );
}

/** Under a list that was cut: the rest of it. */
export function SeeAll({ count, onPress }: { count: number; onPress: () => void }) {
  const { t } = useTranslation();
  return (
    <View style={styles.more}>
      <Button variant="text" label={t("workspaceApps.manage.seeAll", { count })} onPress={onPress} />
    </View>
  );
}

function useChange(app: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useChangeAppAccess(useOrgId(), app);
  const failed = (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
  /** Takes a piece back once a person says so. */
  const takeBack = (title: string, text: string, change: Parameters<typeof mutate>[0]) =>
    confirmAction({
      title,
      text,
      action: t("workspaceApps.outside.takeBack"),
      cancel: t("common.cancel"),
      onConfirm: () => mutate(change, { onError: failed }),
    });
  const askAgain = (host: string) =>
    mutate(
      { hostsAgain: [host] },
      {
        onError: failed,
        onSuccess: ({ request, decides }) => {
          if (request && decides) router.push(appRequestHref(request.id));
          else if (request) toast({ title: sentTo(t, request.decider) });
        },
      },
    );
  return { takeBack, askAgain, isPending };
}

interface Section {
  access: WorkspaceAppAccess;
  archived: boolean;
}

/** The outside hosts a person let an app call (ADR 0408 §4), after those taken back that the live Version still calls. */
function OutsideHosts({ access, archived }: Section) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const { takeBack, askAgain, isPending } = useChange(access.app.id);
  const missing = missingHosts(t, access);
  const { shown, folds } = folded(outsideRows(t, access.hosts), all);
  const ask = t("workspaceApps.versions.ask");
  return (
    <>
      <GroupedHeader>{t("workspaceApps.reach.groups.outside")}</GroupedHeader>
      {access.hosts.length + missing.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.manage.noHosts")} />
      ) : (
        <GroupedList>
          {missing.map(({ host, title, asked }) => (
            <GroupedRow
              key={`missing ${host}`}
              label={title}
              labelLines={0}
              sub={t("workspaceApps.manage.missing")}
              subLines={0}
              {...(asked ? { belowText: t("workspaceApps.share.waiting") } : {})}
              {...(asked || archived
                ? {}
                : {
                    action: {
                      label: ask,
                      said: `${ask}: ${title}`,
                      disabled: isPending,
                      onPress: () => askAgain(host),
                    },
                  })}
            />
          ))}
          {shown.map(({ host, title, lines }) => (
            <GroupedRow
              key={host}
              label={title}
              labelLines={0}
              {...(lines.length > 0 ? { sub: lines.join("\n"), subLines: 0 } : {})}
              action={{
                label: t("workspaceApps.outside.takeBack"),
                said: t("workspaceApps.outside.takeBackName", { host: title }),
                disabled: isPending,
                onPress: () =>
                  takeBack(
                    t("workspaceApps.outside.asking", { name: access.app.name, host: title }),
                    t("workspaceApps.outside.askingLine"),
                    { hostsOut: [host] },
                  ),
              }}
            />
          ))}
        </GroupedList>
      )}
      {folds && !all ? <SeeAll count={access.hosts.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.outside.hint")}</GroupedFooter>
    </>
  );
}

/** Whom it is open to beside its owner, and the way to the screen that adds more. */
function WhoCanUse({ access, archived }: Section) {
  const { t } = useTranslation();
  const names = useReachNames();
  const [all, setAll] = useState(false);
  const { takeBack, isPending } = useChange(access.app.id);
  const rows = audienceRows(t, access, names);
  const { shown, folds } = folded(rows, all);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.share.who")}</GroupedHeader>
      <GroupedList>
        {shown.map((row) => (
          <GroupedRow
            key={row.key}
            leading={<Lead who={row.who} />}
            label={row.name}
            labelLines={0}
            sub={t(`workspaceApps.share.level.${row.level}`)}
            action={{
              label: t("workspaceApps.outside.takeBack"),
              said: t("workspaceApps.manage.removeName", { who: row.name }),
              disabled: isPending,
              onPress: () =>
                takeBack(
                  t("workspaceApps.manage.removing", { app: access.app.name }),
                  t("workspaceApps.manage.removingLine", { who: row.name }),
                  { changes: [{ who: row.who, level: null }] },
                ),
            }}
          />
        ))}
        {rows.length === 0 ? <GroupedRow label={accessText(t, access, names)} labelLines={0} /> : null}
        {archived ? null : (
          <GroupedRow
            label={t("workspaceApps.share.open")}
            accent
            chevron
            onPress={() => router.push(appAccessHref(access.app.id))}
          />
        )}
      </GroupedList>
      {folds && !all ? <SeeAll count={rows.length} onPress={() => setAll(true)} /> : null}
    </>
  );
}

/** The people it isn't open to whom a person let it notify all the same (ADR 0409 §11). */
function NotifiedBeyond({ access }: Pick<Section, "access">) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const { takeBack, isPending } = useChange(access.app.id);
  const people = access.notifies ?? [];
  const { shown, folds } = folded(people, all);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.share.notifies")}</GroupedHeader>
      {people.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.manage.noNotifies")} />
      ) : (
        <GroupedList>
          {shown.map(({ id, name }) => (
            <GroupedRow
              key={id}
              leading={<Face who={{ type: "person", id }} size={FACE} />}
              label={name}
              labelLines={0}
              action={{
                label: t("workspaceApps.outside.takeBack"),
                said: t("workspaceApps.share.stopNotifying", { who: name }),
                disabled: isPending,
                onPress: () =>
                  takeBack(
                    t("workspaceApps.share.stopNotifyingAsk", { name: access.app.name, who: name }),
                    t("workspaceApps.share.stopNotifyingLine"),
                    { notify: [{ person: id, on: false }] },
                  ),
              }}
            />
          ))}
        </GroupedList>
      )}
      {folds && !all ? <SeeAll count={people.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.reach.notifyLine")}</GroupedFooter>
    </>
  );
}

const FACE = 24;

function Lead({ who }: Pick<AudienceRow, "who">) {
  const roles = useRoles(useOrgId()).data?.roles;
  if (who.type === "person") return <Face who={who} size={FACE} />;
  const role = who.type === "role" ? roles?.find(({ id }) => id === who.id) : undefined;
  return role ? (
    <RoleMark color={role.color} icon={role.icon} size={FACE} />
  ) : (
    <Icon name={who.type === "everyone" ? "audienceEveryone" : "members"} size={FACE} />
  );
}

const styles = StyleSheet.create({
  more: { alignItems: "flex-start", paddingTop: SPACE[2] },
});
