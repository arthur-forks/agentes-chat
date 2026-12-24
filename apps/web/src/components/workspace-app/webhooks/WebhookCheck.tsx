import { useWebhookSecrets, type WorkspaceAppWebhook } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { madeSecret, webhookActs, webhookFacts } from "@agenteschat/client/lib/workspace-app-webhooks";
import { Button, Card, Section, SettingNote, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { CommandBlock } from "@/components/machine-bits";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { TakeBack } from "../manage/TakeBack";
import { WebhookAddress } from "./WebhookAddress";

/** A webhook's address, how agentes.chat checks its calls, as the live Version declares it, and the secret it makes. */
export function WebhookCheck({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t, i18n } = useTranslation();
  const facts = webhookFacts(t, i18n.language, hook);
  const { opens } = webhookActs(hook);
  if (facts.length === 0 && !opens) return null;
  return (
    <Section title={t("workspaceApps.webhooks.check.title")}>
      <Card>
        <SettingRows>
          {opens && <WebhookAddress hook={hook} />}
          {facts.map(({ key, title, value, lines }) => (
            <Fragment key={key}>
              <SettingRow
                title={title}
                value={value}
                status={lines?.map((line, i) => (
                  <Fragment key={line}>
                    {i > 0 && <br />}
                    {line}
                  </Fragment>
                ))}
              />
              {key === "signed" && <MadeSecret hook={hook} />}
            </Fragment>
          ))}
        </SettingRows>
      </Card>
    </Section>
  );
}

/** The secret agentes.chat makes and the service signs with, where it is the one who does. It is shown this once. */
function MadeSecret({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { data: secret, mutate, isPending } = useWebhookSecrets(org.id, hook.app.handle, hook.webhook);
  const [asks, setAsks] = useState(false);
  const made = madeSecret(t, i18n.language, hook);
  if (!made) return null;
  const make = () =>
    mutate("secret", {
      onSuccess: () => setAsks(false),
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  return (
    <SettingRow
      title={t("workspaceApps.webhooks.check.secret")}
      status={made.text}
      under={
        secret && (
          <div className="app-hook__secret">
            <SettingNote icon="key" live>
              {t("workspaceApps.webhooks.check.once")}
            </SettingNote>
            <CommandBlock command={secret} copied={t("workspaceApps.webhooks.check.copied")} />
          </div>
        )
      }
    >
      {webhookActs(hook).opens && (
        <Button
          size="sm"
          variant={made.asks ? undefined : "primary"}
          loading={isPending && !asks}
          onClick={() => (made.asks ? setAsks(true) : make())}
        >
          {made.act}
        </Button>
      )}
      {asks && (
        <TakeBack
          title={t("workspaceApps.webhooks.check.asking", { webhook: hook.webhook })}
          line={t("workspaceApps.webhooks.check.askingLine")}
          action={t("workspaceApps.webhooks.check.replace")}
          pending={isPending}
          onConfirm={make}
          onClose={() => setAsks(false)}
        />
      )}
    </SettingRow>
  );
}
