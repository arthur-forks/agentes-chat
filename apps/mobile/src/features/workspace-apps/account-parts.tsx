import type { WorkspaceAppAccount } from "@agenteschat/client";
import { accountIs } from "@agenteschat/client/lib/workspace-app-accounts";
import { useTranslation } from "react-i18next";
import { StyleSheet } from "react-native";
import { Button, Notice } from "@/ui";
import { router } from "@/ui/navigation";
import { appAccountHref } from "../links/logic";
import { useOpenDm } from "../new/useOpenDm";
import { Gap, SettingsPage } from "../settings/parts";
import { goBack } from "../shared/parts";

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
  isDone,
  onLeave,
}: {
  app: string;
  title: string;
  account: WorkspaceAppAccount;
  then: string[];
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
            else router.replace(appAccountHref(app, next, rest));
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
