import type { WorkspaceAppAccess } from "@agenteschat/client";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { webhookRows } from "@agenteschat/client/lib/workspace-app-webhooks";
import { Card, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { SeeAll } from "../manage/SeeAll";

/**
 * The addresses outside services call an app at (ADR 0406 §9), each a row that opens its own page. One that is paused, has
 * Halted calls or was taken back comes first and says so.
 */
export function AppWebhooks({ access }: { access: WorkspaceAppAccess }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const rows = webhookRows(t, access);
  const { shown, folds } = folded(rows, all);
  const title = t("workspaceApps.reach.groups.webhook");
  const open = (webhook: string) =>
    void navigate({
      to: "/org/$orgId/app-manage/$app/webhooks/$webhook",
      params: { orgId: org.id, app: access.app.handle, webhook },
    });
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.webhooks.hint") }}>
      {rows.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.webhooks.none")} />
      ) : (
        <Card>
          <SettingRows>
            {shown.map(({ webhook, lines, state }) => (
              <SettingRow
                key={webhook}
                title={softBreaks(webhook, "._-")}
                status={lines.map((line, i) => (
                  <Fragment key={line}>
                    {i > 0 && <br />}
                    {line}
                  </Fragment>
                ))}
                value={state && t(state === "asked" ? "workspaceApps.share.waiting" : "workspaceApps.webhooks.paused")}
                onOpen={() => open(webhook)}
              />
            ))}
          </SettingRows>
        </Card>
      )}
      {folds && <SeeAll count={rows.length} all={all} onChange={setAll} />}
    </Section>
  );
}
