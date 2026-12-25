import {
  type ManagedWorkspaceApp,
  useChangeAppAccess,
  useDisconnectAppAccount,
  useRoles,
  useWorkspaceAppAccess,
  useWorkspaceAppAccounts,
  type WorkspaceAppAccess,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AccountRow, accountEnding, accountRows } from "@agenteschat/client/lib/workspace-app-accounts";
import { agentRows, missingAgents } from "@agenteschat/client/lib/workspace-app-agents";
import { browserRows, missingBrowsers } from "@agenteschat/client/lib/workspace-app-browsers";
import { askedPersonRows, missingPeople } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { listenerReachRows } from "@agenteschat/client/lib/workspace-app-listeners";
import { type AudienceRow, audienceRows, folded, missingHosts } from "@agenteschat/client/lib/workspace-app-manage";
import { accessText, outsideRows, sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { scheduleRow } from "@agenteschat/client/lib/workspace-app-schedules";
import { webhookRows } from "@agenteschat/client/lib/workspace-app-webhooks";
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
  type RowMenuItem,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { openAgentMore } from "../agents/more-link";
import {
  appAccessHref,
  appAccountHref,
  appAccountKeysHref,
  appManageHref,
  appRequestHref,
  appScheduleHref,
  appWebhookHref,
} from "../links/logic";
import { confirmAction } from "../settings/parts";
import { Face } from "../shared/Face";
import { LoadFailed } from "../shared/FirstUse";
import { useOrgId } from "../shared/hooks";
import { useReachNames } from "./AppRequest";
import { useAskFor } from "./account-parts";
import { ReadPlaces } from "./ReadPlaces";

/**
 * What an app reaches (ADR 0401 §3), as the web's tab: a group for each kind, each piece taken back from its row once a
 * person says so. A kind that is written later has its group here, in the web's order (`ReachTab.tsx`).
 */
export function AppReach({ app, archived }: { app: ManagedWorkspaceApp; archived: boolean }) {
  const { data, error, refetch } = useWorkspaceAppAccess(useOrgId(), app.id);
  if (!data) return error ? <LoadFailed onRetry={() => void refetch()} /> : <SkeletonList rows={5} />;
  return (
    <>
      <Accounts access={data} archived={archived} />
      <OutsideHosts access={data} archived={archived} />
      <Browsers access={data} archived={archived} />
      <Webhooks access={data} />
      <Listeners access={data} archived={archived} />
      <Schedules access={data} />
      <WhoCanUse access={data} archived={archived} />
      <NotifiedBeyond access={data} />
      <Agents access={data} archived={archived} />
      {/* A server of before it could says nothing of places. */}
      {data.places ? <ReadPlaces access={data} archived={archived} /> : null}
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

/** Takes back a piece of what an app reaches, or asks for one again. */
export function useChange(app: string) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useChangeAppAccess(useOrgId(), app);
  const failed = (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
  /** Takes a piece back once a person says so. */
  const takeBack = (title: string, text: string, what: Parameters<typeof mutate>[0]) =>
    confirmAction({
      title,
      text,
      action: t("workspaceApps.outside.takeBack"),
      cancel: t("common.cancel"),
      onConfirm: () => mutate(what, { onError: failed }),
    });
  const askAgain = (
    what: Pick<
      Parameters<typeof mutate>[0],
      | "hostsAgain"
      | "accountsAgain"
      | "webhooksAgain"
      | "listenersAgain"
      | "placesAgain"
      | "viewAgain"
      | "agentsAgain"
      | "makesAgain"
      | "browsersAgain"
      | "peopleAgain"
    >,
  ) =>
    mutate(what, {
      onError: failed,
      onSuccess: ({ request, decides }) => {
        if (request && decides) router.push(appRequestHref(request.id));
        else if (request) toast({ title: sentTo(t, request.decider) });
      },
    });
  const change = (what: Parameters<typeof mutate>[0]) => mutate(what, { onError: failed });
  return { takeBack, askAgain, change, isPending, failed };
}

interface Section {
  access: WorkspaceAppAccess;
  archived: boolean;
}

/**
 * The accounts of outside services an app uses (ADR 0408 §7), as on the web: how each stands, connecting it or asking who
 * may, and taking it back. An app that uses none has no group.
 */
function Accounts({ access, archived }: Section) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const { app } = access;
  const [all, setAll] = useState(false);
  const accounts = useWorkspaceAppAccounts(orgId, app.id, access.accounts.length > 0).data;
  const { takeBack, askAgain, isPending, failed } = useChange(app.id);
  const disconnect = useDisconnectAppAccount(orgId, app.id);
  const askFor = useAskFor();
  const rows = accountRows(t, access, accounts, i18n.language);
  if (rows.length === 0) return null;
  const { shown, folds } = folded(rows, all);
  const title = t("workspaceApps.reach.groups.account");
  const stands = (name: string) => accounts?.find(({ account }) => account === name);
  /** What its button does: one a row, the first thing there is to do about it. */
  const buttonOf = ({ account, act, ask, missing, waits, lists, isEmpty }: AccountRow) => {
    if (missing)
      return waits || archived
        ? null
        : { label: t("workspaceApps.versions.ask"), onPress: () => askAgain({ accountsAgain: [account] }) };
    if (act)
      return {
        label: t(`workspaceApps.accounts.act.${act}`),
        onPress: () => router.push(appAccountHref(app.id, account)),
      };
    if (lists)
      return {
        label: t(`workspaceApps.accounts.${isEmpty ? "addFirst" : "seeMany"}`),
        onPress: () => router.push(appAccountKeysHref(app.id, account)),
      };
    return ask ? askFor(ask) : null;
  };
  const items = ({ account, mayDisconnect }: AccountRow): RowMenuItem[] => [
    ...(mayDisconnect
      ? [
          {
            icon: "link" as const,
            label: t("workspaceApps.accounts.act.disconnect"),
            disabled: disconnect.isPending,
            onPress: () =>
              confirmAction({
                title: t("workspaceApps.accounts.disconnecting", { account }),
                text: accountEnding(t, app.name, "disconnect", stands(account)),
                action: t("workspaceApps.accounts.act.disconnect"),
                cancel: t("common.cancel"),
                onConfirm: () => disconnect.mutate({ account }, { onError: failed }),
              }),
          },
        ]
      : []),
    {
      icon: "trash",
      label: t("workspaceApps.outside.takeBack"),
      destructive: true,
      disabled: isPending,
      onPress: () =>
        takeBack(
          t("workspaceApps.accounts.asking", { app: app.name, account }),
          accountEnding(t, app.name, "takeBack", stands(account)),
          { accountsOut: [account] },
        ),
    },
  ];
  return (
    <>
      <GroupedHeader>{title}</GroupedHeader>
      <GroupedList>
        {shown.map((row) => {
          const { account, lines, missing, waits } = row;
          const button = buttonOf(row);
          return (
            <GroupedRow
              key={`${missing ? "missing " : ""}${account}`}
              label={account}
              labelLines={0}
              sub={lines.join("\n")}
              subLines={0}
              {...(waits ? { belowText: t("workspaceApps.share.waiting") } : {})}
              {...(button ? { action: { ...button, said: `${button.label}: ${account}`, disabled: isPending } } : {})}
              {...(missing
                ? {}
                : { actions: { label: t("connectors.actionsName", { name: account }), items: items(row) } })}
            />
          );
        })}
      </GroupedList>
      {folds && !all ? <SeeAll count={rows.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.accounts.hint")}</GroupedFooter>
    </>
  );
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
                      onPress: () => askAgain({ hostsAgain: [host] }),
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

/**
 * The browsers it drives on a connected computer (ADR 0411 §2) and the people it may ask to come to one (§10), as on the
 * web. An app with none has no group.
 */
function Browsers({ access, archived }: Section) {
  const { t, i18n } = useTranslation();
  const { takeBack, askAgain, isPending } = useChange(access.app.id);
  const missing = [...missingBrowsers(t, access), ...missingPeople(t, access)];
  const rows = [...browserRows(t, i18n.language, access), ...askedPersonRows(t, access)];
  if (missing.length + rows.length === 0) return null;
  const ask = t("workspaceApps.versions.ask");
  return (
    <>
      <GroupedHeader>{t("browser.title")}</GroupedHeader>
      <GroupedList>
        {missing.map(({ title, asked, change }) => (
          <GroupedRow
            key={`missing ${title}`}
            label={title}
            labelLines={0}
            sub={t("workspaceApps.reads.missing")}
            subLines={0}
            {...(asked ? { belowText: t("workspaceApps.share.waiting") } : {})}
            {...(asked || archived
              ? {}
              : {
                  action: {
                    label: ask,
                    said: `${ask}: ${title}`,
                    disabled: isPending,
                    onPress: () => askAgain(change),
                  },
                })}
          />
        ))}
        {rows.map(({ need, title, lines, takesBack }) => (
          <GroupedRow
            key={`${need} ${title}`}
            label={title}
            labelLines={0}
            sub={lines.join("\n")}
            subLines={0}
            action={{
              label: t("workspaceApps.outside.takeBack"),
              said: t("workspaceApps.outside.takeBackName", { host: title }),
              disabled: isPending,
              onPress: () => {
                const { title, line, change } = takesBack(access.app.name);
                takeBack(title, line, change);
              },
            }}
          />
        ))}
      </GroupedList>
    </>
  );
}

/** The addresses outside services call it at (ADR 0406 §9), each a row that opens its own screen. */
function Webhooks({ access }: Pick<Section, "access">) {
  const { t } = useTranslation();
  const [all, setAll] = useState(false);
  const rows = webhookRows(t, access);
  const { shown, folds } = folded(rows, all);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.reach.groups.webhook")}</GroupedHeader>
      {rows.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.webhooks.none")} />
      ) : (
        <GroupedList>
          {shown.map(({ webhook, lines, state }) => (
            <GroupedRow
              key={webhook}
              label={webhook}
              labelLines={0}
              sub={lines.join("\n")}
              subLines={0}
              {...(state
                ? { value: t(state === "asked" ? "workspaceApps.share.waiting" : "workspaceApps.webhooks.paused") }
                : {})}
              chevron
              onPress={() => router.push(appWebhookHref(access.app.handle, webhook))}
            />
          ))}
        </GroupedList>
      )}
      {folds && !all ? <SeeAll count={rows.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.webhooks.hint")}</GroupedFooter>
    </>
  );
}

/** What it may keep running all the time (ADR 0407 §10), as on the web. An app with none has no group. */
function Listeners({ access, archived }: Section) {
  const { t } = useTranslation();
  const { takeBack, askAgain, isPending } = useChange(access.app.id);
  const rows = listenerReachRows(t, access);
  if (rows.length === 0) return null;
  const ask = t("workspaceApps.versions.ask");
  const actionOf = ({ listener, missing, asked }: (typeof rows)[number]) => {
    if (!missing)
      return {
        label: t("workspaceApps.outside.takeBack"),
        said: t("workspaceApps.listeners.takeBackName", { listener }),
        onPress: () =>
          takeBack(
            t("workspaceApps.listeners.asking", { name: access.app.name, listener }),
            t("workspaceApps.listeners.askingLine"),
            { listenersOut: [listener] },
          ),
      };
    if (asked || archived) return null;
    return { label: ask, said: `${ask}: ${listener}`, onPress: () => askAgain({ listenersAgain: [listener] }) };
  };
  return (
    <>
      <GroupedHeader>{t("workspaceApps.reach.groups.listener")}</GroupedHeader>
      <GroupedList>
        {rows.map((row) => {
          const action = actionOf(row);
          return (
            <GroupedRow
              key={row.listener}
              label={row.listener}
              labelLines={0}
              sub={row.line}
              subLines={0}
              {...(row.asked ? { belowText: t("workspaceApps.share.waiting") } : {})}
              {...(action ? { action: { ...action, disabled: isPending } } : {})}
            />
          );
        })}
      </GroupedList>
      <GroupedFooter>{t("workspaceApps.listeners.hint")}</GroupedFooter>
    </>
  );
}

/** When its code runs by itself (ADR 0406 §2), each a row that opens its own screen. An app with none has no group. */
function Schedules({ access }: Pick<Section, "access">) {
  const { t, i18n } = useTranslation();
  const [all, setAll] = useState(false);
  const { schedules = [] } = access;
  if (schedules.length === 0) return null;
  const { shown, folds } = folded(schedules, all);
  return (
    <>
      <GroupedHeader>{t("workspaceApps.schedules.title")}</GroupedHeader>
      <GroupedList>
        {shown.map((one) => {
          const { schedule, state, timing, line } = scheduleRow(t, i18n.language, one);
          return (
            <GroupedRow
              key={schedule}
              label={schedule}
              labelLines={0}
              sub={`${timing}\n${line}`}
              subLines={0}
              {...(state ? { value: state.text } : {})}
              chevron
              onPress={() => router.push(appScheduleHref(access.app.handle, schedule))}
            />
          );
        })}
      </GroupedList>
      {folds && !all ? <SeeAll count={schedules.length} onPress={() => setAll(true)} /> : null}
      <GroupedFooter>{t("workspaceApps.schedules.hint")}</GroupedFooter>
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

/** Its tools that agents may use, and the agents it was let give work to (ADR 0409 §4, §12), as on the web. */
function Agents({ access, archived }: Section) {
  const { t } = useTranslation();
  const { app, tools } = access;
  const { takeBack, askAgain, isPending } = useChange(app.id);
  const ask = t("workspaceApps.versions.ask");
  const settings = t("chat.speedFallback.action");
  return (
    <>
      <GroupedHeader>{t("workspaceApps.reach.groups.tool")}</GroupedHeader>
      <GroupedList>
        {missingAgents(t, access).map(({ need, title, asked, change }) => (
          <GroupedRow
            key={`missing ${need}`}
            label={title}
            labelLines={0}
            sub={t("workspaceApps.reads.missing")}
            subLines={0}
            {...(asked ? { belowText: t("workspaceApps.share.waiting") } : {})}
            {...(asked || archived
              ? {}
              : {
                  action: {
                    label: ask,
                    said: `${ask}: ${title}`,
                    disabled: isPending,
                    onPress: () => askAgain(change),
                  },
                })}
          />
        ))}
        {agentRows(t, access).map(({ need, title, lines, settles, takesBack }) => {
          const out = {
            label: t("workspaceApps.outside.takeBack"),
            said: t("workspaceApps.outside.takeBackName", { host: title }),
            disabled: isPending,
            onPress: () => {
              const { title, line, change } = takesBack(app.name);
              takeBack(title, line, change);
            },
          };
          return (
            <GroupedRow
              key={need}
              label={title}
              labelLines={0}
              sub={lines.join("\n")}
              subLines={0}
              action={
                settles
                  ? { label: settings, said: `${settings}: ${title}`, onPress: () => openAgentMore(settles) }
                  : out
              }
              {...(settles
                ? {
                    actions: {
                      label: t("connectors.actionsName", { name: title }),
                      items: [{ ...out, icon: "trash" as const, destructive: true }],
                    },
                  }
                : {})}
            />
          );
        })}
        {tools.count > 0 ? (
          <GroupedRow
            label={t("workspaceApps.tools.offeredOf", { offered: tools.offered, total: tools.count })}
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
