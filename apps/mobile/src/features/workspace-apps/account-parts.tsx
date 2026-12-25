import { useWorkspaceAppAccess, useWorkspaceApps, type WorkspaceAppAccount } from "@agenteschat/client";
import { accountIs } from "@agenteschat/client/lib/workspace-app-accounts";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { Button, Notice } from "@/ui";
import { router } from "@/ui/navigation";
import { appAccountHref, appPageHref } from "../links/logic";
import { useOpenDm } from "../new/useOpenDm";
import { Gap, SettingsPage } from "../settings/parts";
import { useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";

/** An app's name for whoever has it in their list or looks after it. Null: it is being read. */
export function useAppName(app: string) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const list = useWorkspaceApps(orgId);
  const mine = list.data?.apps.find(({ id }) => id === app);
  const access = useWorkspaceAppAccess(orgId, app, !list.isPending && !mine);
  const name = mine?.name ?? access.data?.app.name;
  return name ?? (access.isError ? t("workspaceApps.one") : null);
}

/** Where a page of an app opens, such as the one where a person signs in to an account the app holds itself. `app`: its id. */
export function useAppPageHref(app: string) {
  const handle = useWorkspaceApps(useOrgId()).data?.apps.find(({ id }) => id === app)?.handle ?? app;
  return (at: string | null) => appPageHref(handle, at);
}

/** To the conversation with whoever an account is asked of. */
export function useAskFor() {
  const { t } = useTranslation();
  const openDm = useOpenDm();
  return (ask: NonNullable<WorkspaceAppAccount["ask"]>) => ({
    label: t("workspaceApps.reach.ask", { name: ask.name }),
    onPress: () => void openDm({ userId: ask.id }),
  });
}

/** It is connected, or there is nothing here to connect it with; then the next one that waits. */
export function Settled({
  app,
  title,
  account,
  then,
  away,
  isDone,
  onLeave,
}: {
  app: string;
  title: string;
  account: WorkspaceAppAccount;
  then: string[];
  /** How the person's own are lent, for the ones after it. */
  away?: string[] | undefined;
  isDone: boolean;
  onLeave?: () => void;
}) {
  const { t } = useTranslation();
  const [next, ...rest] = then;
  return (
    <SettingsPage
      title={title}
      bottom={
        <Button
          variant="primary"
          wide
          label={t(isDone ? "connectFlow.done.ok" : "common.close")}
          onPress={() => {
            onLeave?.();
            if (next === undefined) goBack();
            else router.replace(appAccountHref(app, next, rest, away));
          }}
        />
      }
    >
      <Gap />
      <Notice icon={account.state === "connected" ? "check" : "info"} style={styles.notice}>
        {accountIs(t, account)}
      </Notice>
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
});
