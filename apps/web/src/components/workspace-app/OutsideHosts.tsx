import { useChangeAppAccess, type WorkspaceAppAccess } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { folded, missingHosts } from "@agenteschat/client/lib/workspace-app-manage";
import { outsideRows, sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { SeeAll } from "./manage/SeeAll";
import { TakeBack } from "./manage/TakeBack";
import { RequestDialog } from "./ReachRequest";

/**
 * The outside hosts a person let an app call (ADR 0408 §4), each to take back at once by its owner and by whoever
 * manages the workspace's apps. One taken back that the live Version still calls stays in sight, to be asked for again.
 */
export function OutsideHosts({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useChangeAppAccess(org.id, access.app.id);
  const [all, setAll] = useState(false);
  const [taking, setTaking] = useState<{ host: string; title: string } | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const failed = (error: unknown) => toast.show(errorText(t, error), "error");
  const takeBack = (host: string) =>
    mutate({ hostsOut: [host] }, { onSuccess: () => setTaking(null), onError: failed });
  const askAgain = (host: string) =>
    mutate(
      { hostsAgain: [host] },
      {
        onSuccess: ({ request, decides }) => {
          if (request && decides) setRequest(request.id);
          else if (request) toast.show(sentTo(t, request.decider));
        },
        onError: failed,
      },
    );
  // What needs a person comes first, and is never folded away.
  const missing = missingHosts(t, access);
  const { shown, folds } = folded(outsideRows(t, access.hosts), all);
  const title = t("workspaceApps.reach.groups.outside");
  return (
    <Section title={title} info={{ name: t("common.about", { label: title }), text: t("workspaceApps.outside.hint") }}>
      {access.hosts.length + missing.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.manage.noHosts")} />
      ) : (
        <Card>
          <SettingRows>
            {missing.map((row) => (
              <SettingRow
                key={`missing ${row.host}`}
                fit
                title={softBreaks(row.title, ".")}
                status={t("workspaceApps.manage.missing")}
                value={row.asked ? t("workspaceApps.share.waiting") : undefined}
              >
                {!row.asked && !archived && (
                  <Button
                    size="sm"
                    aria-label={`${t("workspaceApps.versions.ask")}: ${row.title}`}
                    loading={isPending && variables.hostsAgain?.includes(row.host)}
                    disabled={isPending}
                    onClick={() => askAgain(row.host)}
                  >
                    {t("workspaceApps.versions.ask")}
                  </Button>
                )}
              </SettingRow>
            ))}
            {shown.map((row) => (
              <SettingRow
                key={row.host}
                fit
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
                  onClick={() => setTaking(row)}
                >
                  {t("workspaceApps.outside.takeBack")}
                </Button>
              </SettingRow>
            ))}
          </SettingRows>
        </Card>
      )}
      {folds && <SeeAll count={access.hosts.length} all={all} onChange={setAll} />}
      {taking && (
        <TakeBack
          title={t("workspaceApps.outside.asking", { name: access.app.name, host: taking.title })}
          line={t("workspaceApps.outside.askingLine")}
          action={t("workspaceApps.outside.takeBack")}
          pending={isPending}
          onConfirm={() => takeBack(taking.host)}
          onClose={() => setTaking(null)}
        />
      )}
      {request && <RequestDialog id={request} onClose={() => setRequest(null)} />}
    </Section>
  );
}
