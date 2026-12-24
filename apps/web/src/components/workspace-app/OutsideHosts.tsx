import { useChangeAppAccess, useWorkspaceAppAccess, type WorkspaceAppAccessChange } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { outsideRows } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, Dialog, DialogFooter, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";

interface Of {
  orgId: string;
  app: { id: string; name: string };
}

/**
 * The outside hosts a person let an app call (ADR 0408 §4), each to take back at once by its owner and by whoever manages
 * the workspace's apps. Nothing for an app that calls none. It loads beside who can use the app, which says a failure.
 */
export function OutsideHosts({ orgId, app }: Of) {
  const { t } = useTranslation();
  const { data } = useWorkspaceAppAccess(orgId, app.id);
  return (
    <TakeBack
      orgId={orgId}
      app={app.id}
      title={t("workspaceApps.reach.groups.outside")}
      hint={t("workspaceApps.outside.hint")}
      rows={outsideRows(t, data?.hosts ?? []).map(({ host, title, lines }) => ({
        id: host,
        title,
        lines,
        action: t("workspaceApps.outside.takeBackName", { host: title }),
        asking: t("workspaceApps.outside.asking", { name: app.name, host: title }),
        change: { hostsOut: [host] },
      }))}
      askingLine={t("workspaceApps.outside.askingLine")}
    />
  );
}

/** The people an app isn't open to whom it may notify all the same (ADR 0409 §11), each to take back at once. */
export function NotifiedBeyond({ orgId, app }: Of) {
  const { t } = useTranslation();
  const { data } = useWorkspaceAppAccess(orgId, app.id);
  return (
    <TakeBack
      orgId={orgId}
      app={app.id}
      title={t("workspaceApps.share.notifies")}
      hint={t("workspaceApps.reach.notifyLine")}
      rows={(data?.notifies ?? []).map(({ id, name }) => ({
        id,
        title: name,
        lines: [],
        action: t("workspaceApps.share.stopNotifying", { who: name }),
        asking: t("workspaceApps.share.stopNotifyingAsk", { name: app.name, who: name }),
        change: { notify: [{ person: id, on: false }] },
      }))}
      askingLine={t("workspaceApps.share.stopNotifyingLine")}
    />
  );
}

interface Approved {
  id: string;
  title: string;
  lines: string[];
  /** The button's name for a screen reader, and what is asked before it is taken back. */
  action: string;
  asking: string;
  change: WorkspaceAppAccessChange;
}

/** What a person approved of an app, each with the button that ends it. */
function TakeBack({
  orgId,
  app,
  title,
  hint,
  rows,
  askingLine,
}: {
  orgId: string;
  app: string;
  title: string;
  hint: string;
  rows: Approved[];
  askingLine: string;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  const { mutate, isPending } = useChangeAppAccess(orgId, app);
  const [asking, setAsking] = useState<Approved | null>(null);
  if (rows.length === 0) return null;
  const takeBack = (change: WorkspaceAppAccessChange) =>
    mutate(change, {
      onSuccess: () => setAsking(null),
      onError: (error) => toast.show(errorText(t, error), "error"),
    });
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: hint }}>
      <Card>
        <SettingRows>
          {rows.map((row) => (
            <SettingRow
              key={row.id}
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
              <Button size="sm" aria-label={row.action} onClick={() => setAsking(row)}>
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
          title={asking.asking}
          description={askingLine}
          closeLabel={t("common.close")}
          size="sm"
        >
          <DialogFooter>
            <Button onClick={() => setAsking(null)}>{t("common.cancel")}</Button>
            <Button variant="danger" loading={isPending} onClick={() => takeBack(asking.change)}>
              {t("workspaceApps.outside.takeBack")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
    </Section>
  );
}
