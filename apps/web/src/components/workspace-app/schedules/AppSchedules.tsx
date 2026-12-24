import type { WorkspaceAppAccess } from "@agenteschat/client";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { scheduleRow } from "@agenteschat/client/lib/workspace-app-schedules";
import { Card, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { SeeAll } from "../manage/SeeAll";

/**
 * When an app's code runs by itself (ADR 0406 §2), each a row that opens its own page. Nobody approves a schedule, for it
 * reaches nothing: it is here because it keeps running. An app with none has no section.
 */
export function AppSchedules({ access }: { access: WorkspaceAppAccess }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const navigate = useNavigate();
  const [all, setAll] = useState(false);
  const { schedules = [] } = access;
  if (schedules.length === 0) return null;
  const { shown, folds } = folded(schedules, all);
  const title = t("workspaceApps.schedules.title");
  const open = (schedule: string) =>
    void navigate({
      to: "/org/$orgId/app-manage/$app/schedules/$schedule",
      params: { orgId: org.id, app: access.app.handle, schedule },
    });
  return (
    <Section
      title={title}
      info={{ name: t("common.about", { label: title }), text: t("workspaceApps.schedules.hint") }}
    >
      <Card>
        <SettingRows>
          {shown.map((one) => {
            const { schedule, state, timing, line } = scheduleRow(t, i18n.language, one);
            return (
              <SettingRow
                key={schedule}
                title={softBreaks(schedule, "._-")}
                status={
                  <>
                    {timing}
                    <br />
                    {line}
                  </>
                }
                value={state?.text}
                onOpen={() => open(schedule)}
              />
            );
          })}
        </SettingRows>
      </Card>
      {folds && <SeeAll count={schedules.length} all={all} onChange={setAll} />}
    </Section>
  );
}
