import {
  useArrangeWorkspaceApps,
  useMuteApp,
  useWorkspaceApps,
  type WorkspaceAppEntry,
  type WorkspaceAppPlace,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { APP_PLACES, appBeside, appsAt, moveApp, placeApp } from "@agenteschat/client/lib/workspace-apps";
import { useCallback } from "react";
import { useTranslation } from "react-i18next";
import { type IconName, type RowMenuItem, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { lentAppHref } from "../links/logic";
import { useOpenDm } from "../new/useOpenDm";
import { useDirectory, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";

const PLACE_ACTIONS = {
  shown: { label: "mobile.workspaceApps.show", icon: "eye" },
  more: { label: "workspaceApps.places.toMore", icon: "more" },
  hidden: { label: "mobile.workspaceApps.hide", icon: "eyeoff" },
} as const satisfies Record<WorkspaceAppPlace, { label: string; icon: IconName }>;

/** My Workspace apps (ADR 0260, addendum of 2026-12-21): for the home's row, and the list it opens. */
export function useMyApps() {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data, isLoading, isError, refetch } = useWorkspaceApps(orgId);
  const change = useArrangeWorkspaceApps(orgId);
  const { mutate: mute } = useMuteApp(orgId);
  const toast = useToast();
  const dir = useDirectory();
  const openDm = useOpenDm();
  const apps = data?.apps ?? [];
  const builders = (data?.ask?.agentIds ?? []).flatMap((id) => dir.agentById.get(id) ?? []);

  const setMuted = ({ id, name }: WorkspaceAppEntry, muted: boolean) =>
    mute(
      { id, muted },
      {
        onSuccess: () => muted && toast({ title: t("workspaceApps.notices.mutedLine", { app: name }) }),
        onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
      },
    );
  /** Its notifications quiet or not, what it holds of mine, where else it may stand, then one up or down among those beside it. */
  const menu = (app: WorkspaceAppEntry): RowMenuItem[] => [
    {
      label: t(app.muted ? "workspaceApps.notices.unmute" : "workspaceApps.notices.mute"),
      icon: app.muted ? "sound" : "mute",
      section: "notices",
      onPress: () => setMuted(app, !app.muted),
    },
    {
      label: t("workspaceApps.lending.open"),
      icon: "key",
      section: "notices",
      onPress: () => router.push(lentAppHref(app.handle)),
    },
    ...APP_PLACES.filter((place) => place !== app.place).map((place) => ({
      label: t(PLACE_ACTIONS[place].label),
      icon: PLACE_ACTIONS[place].icon,
      section: "place",
      onPress: () => change((now) => placeApp(now, app.id, place)),
    })),
    ...([-1, 1] as const)
      .filter((by) => appBeside(apps, app.id, by))
      .map((by) => ({
        label: t(by < 0 ? "contextMenu.moveUp" : "contextMenu.moveDown"),
        icon: by < 0 ? ("up" as const) : ("down" as const),
        section: "order",
        onPress: () => change((now) => moveApp(now, app.id, by)),
      })),
  ];

  /**
   * To the conversation with an agent that builds apps, the request begun in its field; which one, where several do.
   * With none, the list of apps says what is missing.
   */
  const ask = async () => {
    const [first, ...others] = builders;
    if (!first) return router.push("/apps");
    const agentId = others.length
      ? await pickOne({
          title: t("workspaceApps.ask"),
          options: builders.map(({ id, name, role }) => ({
            key: id,
            label: name,
            sub: role ?? undefined,
            leading: { kind: "agent", agentId: id },
          })),
        })
      : first.id;
    if (agentId) await openDm({ agentId }, { compose: true, text: `${t("workspaceApps.askDraft")} ` });
  };

  return {
    /** This server runs apps. Unknown until the list is here. */
    on: data?.on ?? null,
    apps,
    shown: appsAt(apps, "shown"),
    /** I may ask an agent for an app. */
    mayAsk: Boolean(data?.ask),
    builderCount: builders.length,
    ask,
    menu,
    /** With no app, only whoever may ask for one has anything on the home. */
    onHome: apps.length > 0 || Boolean(data?.ask),
    isLoading,
    isError,
    refetch,
  };
}

export type MyApps = ReturnType<typeof useMyApps>;

/** What an app says beside its name. */
export function useAppStatus() {
  const { t } = useTranslation();
  return useCallback(
    ({ draft, state, waiting = 0, unread = 0, muted }: WorkspaceAppEntry) =>
      [
        waiting > 0 && t("notifications.summaryWaiting", { count: waiting }),
        waiting === 0 && unread > 0 && t("shell.unread", { count: unread }),
        muted && t("workspaceApps.notices.muted"),
        draft && t("workspaceApps.draft"),
        state === "paused" && t("workspaceApps.paused"),
      ]
        .filter(Boolean)
        .join(" · "),
    [t],
  );
}
