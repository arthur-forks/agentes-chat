import { useDecideWebhook, type WorkspaceAppCallsDecision, type WorkspaceAppWebhook } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { haltedRows, hasMoreHalted, webhookActs } from "@agenteschat/client/lib/workspace-app-webhooks";
import { Button, Card, Section, SettingNote, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { TakeBack } from "../manage/TakeBack";

/** A webhook's calls that wait for a person, by what went wrong: each group, and all of them, handled again or dropped. */
export function HaltedCalls({ hook }: { hook: WorkspaceAppWebhook }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const decide = useDecideWebhook(org.id, hook.app.handle, hook.webhook);
  const [dropping, setDropping] = useState<{ what?: string; count: number } | null>(null);
  if (hook.halted.count === 0) return null;
  const rows = haltedRows(t, i18n.language, hook);
  const may = webhookActs(hook);
  const press = (decision: WorkspaceAppCallsDecision) =>
    decide.mutate(decision, {
      onSuccess: (count) => {
        setDropping(null);
        toast.show(t(`workspaceApps.webhooks.waits.${decision.act === "retry" ? "retried" : "discarded"}`, { count }));
      },
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  const under = (act: WorkspaceAppCallsDecision["act"], what?: string) =>
    decide.isPending &&
    typeof decide.variables === "object" &&
    decide.variables.act === act &&
    decide.variables.what === what;
  const acts = (which: { what?: string; count: number; title?: string }) => {
    const { what, count, title: of } = which;
    const all = what === undefined;
    const [retry, discard] = [
      t(`workspaceApps.webhooks.waits.${all ? "retryAll" : "retry"}`),
      t(`workspaceApps.webhooks.waits.${all ? "discardAll" : "discard"}`),
    ];
    return (
      <>
        {may.retries && (
          <Button
            size="sm"
            aria-label={of && `${retry}: ${of}`}
            loading={under("retry", what)}
            disabled={decide.isPending}
            onClick={() => press({ act: "retry", what })}
          >
            {retry}
          </Button>
        )}
        {may.discards && (
          <Button
            size="sm"
            aria-label={of && `${discard}: ${of}`}
            disabled={decide.isPending}
            onClick={() => setDropping({ what, count })}
          >
            {discard}
          </Button>
        )}
      </>
    );
  };
  const title = t("workspaceApps.webhooks.waits.title");
  return (
    <Section
      title={title}
      info={{ name: t("common.about", { label: title }), text: t("workspaceApps.webhooks.waits.hint") }}
      action={(rows.length > 1 || hasMoreHalted(hook)) && acts({ count: hook.halted.count })}
    >
      <Card>
        <SettingRows>
          {rows.map((row) => (
            <SettingRow key={row.what} fit title={softBreaks(row.title, "._/")} status={row.line}>
              {acts(row)}
            </SettingRow>
          ))}
        </SettingRows>
      </Card>
      {hasMoreHalted(hook) && (
        <SettingNote icon="info" quiet>
          {t("workspaceApps.webhooks.waits.more")}
        </SettingNote>
      )}
      {dropping && (
        <TakeBack
          title={t("workspaceApps.webhooks.waits.asking", { count: dropping.count })}
          line={t("workspaceApps.webhooks.waits.askingLine")}
          action={t("workspaceApps.webhooks.waits.discard")}
          pending={decide.isPending}
          onConfirm={() => press({ act: "discard", what: dropping.what })}
          onClose={() => setDropping(null)}
        />
      )}
    </Section>
  );
}
