import { useChangeAppAccess, type WorkspaceAppAccess, type WorkspaceAppAccessChange } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { agentRows, type GivenAgentRow, missingAgents } from "@agenteschat/client/lib/workspace-app-agents";
import type { AppTab } from "@agenteschat/client/lib/workspace-app-manage";
import { sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { RequestDialog } from "../ReachRequest";
import { TakeBack } from "./TakeBack";

/**
 * What an app and the agents have of each other (ADR 0409 §4, §12): its tools that they may use, and the agents it was let
 * give work to, each as its manager has it, to take back at once.
 */
export function AppAgents({
  access,
  archived,
  onTab,
}: {
  access: WorkspaceAppAccess;
  archived: boolean;
  onTab: (tab: AppTab) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const navigate = useNavigate();
  const { mutate, isPending } = useChangeAppAccess(org.id, access.app.id);
  const [asking, setAsking] = useState<GivenAgentRow | null>(null);
  /** The missing one whose approval was asked for last. */
  const [asked, setAsked] = useState<string | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const change = (what: WorkspaceAppAccessChange, then: (now: WorkspaceAppAccess) => void) =>
    mutate(what, { onSuccess: then, onError: (error) => toast.show(errorText(t, error), "error") });
  const { count, offered } = access.tools;
  const taking = asking?.takesBack(access.app.name);
  return (
    <Section title={t("workspaceApps.reach.groups.tool")}>
      <Card>
        <SettingRows>
          {missingAgents(t, access).map((row) => (
            <SettingRow
              key={`missing ${row.need}`}
              fit
              title={softBreaks(row.title, "._")}
              status={t("workspaceApps.reads.missing")}
              value={row.asked ? t("workspaceApps.share.waiting") : undefined}
            >
              {!row.asked && !archived && (
                <Button
                  size="sm"
                  aria-label={`${t("workspaceApps.versions.ask")}: ${row.title}`}
                  loading={isPending && asked === row.need}
                  disabled={isPending}
                  onClick={() => {
                    setAsked(row.need);
                    change(row.change, ({ request: sent, decides }) => {
                      if (sent && decides) setRequest(sent.id);
                      else if (sent) toast.show(sentTo(t, sent.decider));
                    });
                  }}
                >
                  {t("workspaceApps.versions.ask")}
                </Button>
              )}
            </SettingRow>
          ))}
          {agentRows(t, access).map((row) => (
            <SettingRow
              key={row.need}
              fit
              title={row.title}
              status={row.lines.map((line, i) => (
                <Fragment key={line}>
                  {i > 0 && <br />}
                  {line}
                </Fragment>
              ))}
            >
              {row.settles && (
                <Button
                  size="sm"
                  aria-label={`${t("chat.speedFallback.action")}: ${row.title}`}
                  onClick={() =>
                    void navigate({
                      to: "/org/$orgId/agents/$agentId",
                      params: { orgId: org.id, agentId: row.settles as string },
                      search: { tab: "settings", sec: "brakes" },
                    })
                  }
                >
                  {t("chat.speedFallback.action")}
                </Button>
              )}
              <Button
                size="sm"
                aria-label={t("workspaceApps.outside.takeBackName", { host: row.title })}
                onClick={() => setAsking(row)}
              >
                {t("workspaceApps.outside.takeBack")}
              </Button>
            </SettingRow>
          ))}
          {count > 0 ? (
            <SettingRow
              title={t("workspaceApps.tools.offeredOf", { offered, total: count })}
              onOpen={() => onTab("tools")}
            />
          ) : (
            <SettingRow title={t("workspaceApps.tools.none")} />
          )}
        </SettingRows>
      </Card>
      {taking && (
        <TakeBack
          title={taking.title}
          line={taking.line}
          action={t("workspaceApps.outside.takeBack")}
          pending={isPending}
          onConfirm={() => change(taking.change, () => setAsking(null))}
          onClose={() => setAsking(null)}
        />
      )}
      {request && <RequestDialog id={request} onClose={() => setRequest(null)} />}
    </Section>
  );
}
