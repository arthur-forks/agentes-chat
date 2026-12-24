import { useChangeAppAccess, useWorkspaceAppAccess } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { outsideRows } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, Dialog, DialogFooter, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";

/**
 * The outside hosts a person let an app call (ADR 0408 §4), each to take back at once by its owner and by whoever manages
 * the workspace's apps. Nothing for an app that calls none. It loads beside who can use the app, which says a failure.
 */
export function OutsideHosts({ orgId, app }: { orgId: string; app: { id: string; name: string } }) {
  const { t } = useTranslation();
  const toast = useToast();
  const { data } = useWorkspaceAppAccess(orgId, app.id);
  const { mutate, isPending } = useChangeAppAccess(orgId, app.id);
  const [asking, setAsking] = useState<{ host: string; title: string } | null>(null);
  if (!data || data.hosts.length === 0) return null;
  const title = t("workspaceApps.reach.groups.outside");
  const takeBack = (host: string) =>
    mutate(
      { hostsOut: [host] },
      { onSuccess: () => setAsking(null), onError: (error) => toast.show(errorText(t, error), "error") },
    );
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.outside.hint") }}>
      <Card>
        <SettingRows>
          {outsideRows(t, data.hosts).map((row) => (
            <SettingRow
              key={row.host}
              title={softBreaks(row.title, ".")}
              status={
                row.lines.length > 0
                  ? row.lines.map((line, i) => (
                      <Fragment key={line}>
                        {i > 0 && <br />}
                        {line}
                      </Fragment>
                    ))
                  : undefined
              }
            >
              <Button
                size="sm"
                aria-label={t("workspaceApps.outside.takeBackName", { host: row.title })}
                onClick={() => setAsking(row)}
              >
                {t("workspaceApps.outside.takeBack")}
              </Button>
            </SettingRow>
          ))}
        </SettingRows>
      </Card>
      {asking && (
        <Dialog
          open
          onOpenChange={(open) => !open && setAsking(null)}
          title={t("workspaceApps.outside.asking", { name: app.name, host: asking.title })}
          description={t("workspaceApps.outside.askingLine")}
          closeLabel={t("common.close")}
          size="sm"
        >
          <DialogFooter>
            <Button onClick={() => setAsking(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" loading={isPending} onClick={() => takeBack(asking.host)}>
              {t("workspaceApps.outside.takeBack")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </Section>
  );
}
