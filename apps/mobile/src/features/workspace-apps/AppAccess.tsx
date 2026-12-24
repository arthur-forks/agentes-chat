import { APP_REACH_WHY_CHARS } from "@agenteschat/adapters/app-guards";
import {
  useChangeAppAccess,
  useRoles,
  useWorkspaceAppAccess,
  type WorkspaceAppAccess,
  type WorkspaceAppAccessChange,
  type WorkspaceAppLevel,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import {
  accessChange,
  accessOf,
  accessText,
  outsideRows,
  reachTitle,
  sentTo,
} from "@agenteschat/client/lib/workspace-app-reach";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  RoleMark,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { appAccessHref, appRequestHref } from "../links/logic";
import { confirmAction, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { AccessList, type AccessListRow } from "../shared/AccessList";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory, useOrgId } from "../shared/hooks";
import { goBack, successHaptic } from "../shared/parts";
import { TextArea } from "../shared/TextArea";
import { useReachNames } from "./AppRequest";

/** Whom an app is open to and what it asks now, over its tools in Settings › Apps, each a tap away. */
export function WhoCanUse({ app }: { app: string }) {
  const { t } = useTranslation();
  const names = useReachNames();
  const { data, error, refetch } = useWorkspaceAppAccess(useOrgId(), app);
  if (!data) return error ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={1} />;
  const { request } = data;
  return (
    <>
      <GroupedHeader>{t("workspaceApps.share.who")}</GroupedHeader>
      <GroupedList>
        <GroupedRow
          label={accessText(t, data, names)}
          labelLines={0}
          chevron
          onPress={() => router.push(appAccessHref(app))}
        />
        {request ? (
          <GroupedRow
            label={t("workspaceApps.reach.see")}
            sub={reachTitle(t, request)}
            subLines={0}
            subTone="amber"
            chevron
            onPress={() => router.push(appRequestHref(request.id))}
          />
        ) : null}
      </GroupedList>
    </>
  );
}

/** The outside hosts a person let an app call (ADR 0408 §4), as on the web. */
export function OutsideHosts({ app, name }: { app: string; name: string }) {
  const { t } = useTranslation();
  const { data } = useWorkspaceAppAccess(useOrgId(), app);
  return (
    <TakeBack
      app={app}
      title={t("workspaceApps.reach.groups.outside")}
      hint={t("workspaceApps.outside.hint")}
      rows={outsideRows(t, data?.hosts ?? []).map(({ host, title, lines }) => ({
        id: host,
        title,
        lines,
        action: t("workspaceApps.outside.takeBackName", { host: title }),
        asking: t("workspaceApps.outside.asking", { name, host: title }),
        change: { hostsOut: [host] },
      }))}
      askingLine={t("workspaceApps.outside.askingLine")}
    />
  );
}

/** The people an app isn't open to whom it may notify all the same (ADR 0409 §11), as on the web. */
export function NotifiedBeyond({ app, name }: { app: string; name: string }) {
  const { t } = useTranslation();
  const { data } = useWorkspaceAppAccess(useOrgId(), app);
  return (
    <TakeBack
      app={app}
      title={t("workspaceApps.share.notifies")}
      hint={t("workspaceApps.reach.notifyLine")}
      rows={(data?.notifies ?? []).map((person) => ({
        id: person.id,
        title: person.name,
        lines: [],
        action: t("workspaceApps.share.stopNotifying", { who: person.name }),
        asking: t("workspaceApps.share.stopNotifyingAsk", { name, who: person.name }),
        change: { notify: [{ person: person.id, on: false }] },
      }))}
      askingLine={t("workspaceApps.share.stopNotifyingLine")}
    />
  );
}

interface Approved {
  id: string;
  title: string;
  lines: string[];
  /** The button's name for VoiceOver, and what is asked before it is taken back. */
  action: string;
  asking: string;
  change: WorkspaceAppAccessChange;
}

/** What a person approved of an app: a tap takes one back, asked first. */
function TakeBack({
  app,
  title,
  hint,
  rows,
  askingLine,
}: {
  app: string;
  title: string;
  hint: string;
  rows: Approved[];
  askingLine: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useChangeAppAccess(useOrgId(), app);
  if (rows.length === 0) return null;
  const takeBack = ({ asking, change }: Approved) =>
    confirmAction({
      title: asking,
      text: askingLine,
      action: t("workspaceApps.outside.takeBack"),
      cancel: t("common.cancel"),
      onConfirm: () => mutate(change, { onError: (error) => toast({ title: errorText(t, error), icon: "x" }) }),
    });
  return (
    <>
      <GroupedHeader>{title}</GroupedHeader>
      <GroupedList>
        {rows.map((row) => (
          <GroupedRow
            key={row.id}
            label={row.title}
            labelLines={0}
            {...(row.lines.length > 0 ? { sub: row.lines.join("\n"), subLines: 0 } : {})}
            action={{
              label: t("workspaceApps.outside.takeBack"),
              said: row.action,
              disabled: isPending,
              onPress: () => takeBack(row),
            }}
          />
        ))}
      </GroupedList>
      <GroupedFooter>{hint}</GroupedFooter>
    </>
  );
}

/**
 * Who may use a Workspace app (ADR 0401 §3), as the web's dialog: what is taken away ends as it is saved, and what is
 * added is asked in the app's request, which opens next for whoever approves. `app`: its id.
 */
export function AppAccessScreen({ app }: { app: string }) {
  const { t } = useTranslation();
  const { data, error, refetch } = useWorkspaceAppAccess(useOrgId(), app);
  if (data) return <Access access={data} />;
  return (
    <SettingsPage title={t("workspaceApps.share.who")}>
      {isGone(error) ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
    </SettingsPage>
  );
}

type Level = WorkspaceAppLevel | "none";
const LEVELS: Level[] = ["none", "use", "edit"];

function Access({ access }: { access: WorkspaceAppAccess }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const dir = useDirectory();
  const roles = useRoles(orgId).data?.roles ?? [];
  const change = useChangeAppAccess(orgId, access.app.id);
  // As it was when it opened: what someone else changes meanwhile isn't undone by saving this.
  const [before] = useState(() => accessOf(access));
  const [levels, setLevels] = useState(before.levels);
  const [tools, setTools] = useState(before.tools);
  const [why, setWhy] = useState("");
  const missing = access.tools.count - access.tools.offered;
  const sent = accessChange(before, { levels, tools, why });
  const leave = useUnsavedGuard(sent !== null);

  const save = () => {
    if (!sent) return;
    change.mutate(sent, {
      onError: (error) => toast({ title: errorText(t, error, i18n.language), icon: "x" }),
      onSuccess: ({ request, decides }) => {
        leave();
        if (request && decides) return router.replace(appRequestHref(request.id));
        successHaptic();
        toast({ title: request ? sentTo(t, request.decider) : t("vault.access.saved") });
        goBack();
      },
    });
  };
  const row = (key: string, about: Pick<AccessListRow<Level>, "icon" | "leading" | "label" | "hint">) => {
    const waits = before.waiting.has(key) && levels.get(key) === before.levels.get(key);
    return {
      key,
      ...about,
      ...(waits ? { hint: t("workspaceApps.share.waiting") } : {}),
      level: levels.get(key) ?? ("none" as const),
      levels: LEVELS,
      onChange: (level: Level) => {
        const next = new Map(levels);
        if (level === "none") next.delete(key);
        else next.set(key, level);
        setLevels(next);
      },
    };
  };
  const levelName = (level: Level) =>
    level === "none" ? t("vault.access.level.none") : t(`workspaceApps.share.level.${level}`);
  return (
    <SettingsPage
      title={t("workspaceApps.share.title", { name: access.app.name })}
      subtitle={t(access.decides ? "workspaceApps.share.hint" : "workspaceApps.share.hintAsk")}
      busy={change.isPending}
      locked={change.isPending}
      action={{ label: t("common.save"), onPress: save, disabled: !sent || change.isPending }}
    >
      <View style={styles.bleed}>
        <AccessList
          levelName={levelName}
          rows={[
            row("everyone", {
              icon: "members",
              label: t("vault.access.everyone"),
              hint: t("workspaceApps.share.everyoneText"),
            }),
          ]}
        />
        <AccessList
          title={t("vault.access.roles")}
          levelName={levelName}
          rows={sortRoles(roles.filter((role) => !isEveryone(role))).map((role) =>
            row(`r:${role.id}`, {
              icon: "shield",
              leading: <RoleMark color={role.color} icon={role.icon} size={24} />,
              label: role.name,
            }),
          )}
        />
        <AccessList
          title={t("vault.access.peopleGroup")}
          levelName={levelName}
          rows={[...dir.memberById.values()]
            .filter(({ userId }) => userId !== access.owner?.id)
            .map((member) => row(`u:${member.userId}`, { icon: "person", label: member.name, hint: member.email }))}
        />
      </View>
      {missing > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.tools.title")}</GroupedHeader>
          <GroupedList>
            <GroupedRow
              label={t("workspaceApps.share.tools", { count: missing })}
              labelLines={0}
              toggle={tools}
              onPress={() => setTools(!tools)}
            />
          </GroupedList>
          <GroupedFooter>{t("workspaceApps.tools.hint")}</GroupedFooter>
        </>
      ) : null}
      {access.decides ? null : (
        <>
          <GroupedHeader>{t("workspaceApps.share.why")}</GroupedHeader>
          <TextArea
            value={why}
            onChangeText={setWhy}
            accessibilityLabel={t("workspaceApps.share.why")}
            limit={{ max: APP_REACH_WHY_CHARS }}
          />
        </>
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  // The shared access list brings its own side margins; the settings page has them already.
  bleed: { marginHorizontal: -SPACE[4] },
});
