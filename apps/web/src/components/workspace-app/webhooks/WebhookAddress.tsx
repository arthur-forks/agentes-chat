import { useWebhookSecrets, type WorkspaceAppWebhook } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { Button, SettingRow } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { CommandBlock } from "@/components/machine-bits";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { TakeBack } from "../manage/TakeBack";

/** A webhook's address, hidden until a person asks for it. Another one is made by whoever manages the workspace's apps. */
export function WebhookAddress({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { app, webhook, manages } = hook;
  const { data: address, mutate, isPending, variables } = useWebhookSecrets(org.id, app.handle, webhook);
  const [asks, setAsks] = useState(false);
  const press = (what: "address" | "renew") =>
    mutate(what, {
      onSuccess: () => {
        setAsks(false);
        if (what === "renew") toast.show(t("workspaceApps.webhooks.address.renewed"));
      },
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  return (
    <SettingRow
      title={t("workspaceApps.webhooks.address.title")}
      hint={t("workspaceApps.webhooks.address.hint")}
      status={address ? undefined : t("workspaceApps.webhooks.address.hidden")}
      under={address && <CommandBlock command={address} copied={t("workspaceApps.webhooks.address.copied")} />}
    >
      {!address && (
        <Button size="sm" loading={isPending && variables === "address"} onClick={() => press("address")}>
          {t("workspaceApps.webhooks.address.show")}
        </Button>
      )}
      {manages && (
        <Button size="sm" icon="refresh" onClick={() => setAsks(true)}>
          {t("workspaceApps.webhooks.address.renew")}
        </Button>
      )}
      {asks && (
        <TakeBack
          title={t("workspaceApps.webhooks.address.asking", { webhook })}
          line={t("workspaceApps.webhooks.address.askingLine")}
          action={t("workspaceApps.webhooks.address.renew")}
          pending={isPending}
          onConfirm={() => press("renew")}
          onClose={() => setAsks(false)}
        />
      )}
    </SettingRow>
  );
}
