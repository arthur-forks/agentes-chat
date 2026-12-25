import { useChangeAppAccess, type WorkspaceAppAccess, type WorkspaceAppAccessChange } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type BrowserRow, browserRows, missingBrowsers } from "@agenteschat/client/lib/workspace-app-browsers";
import { askedPersonRows, missingPeople } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import { Button, Card, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { RequestDialog } from "../ReachRequest";
import { TakeBack } from "./TakeBack";

/** What was sent is this row's own. */
const sameChange = (one: WorkspaceAppAccessChange, other: WorkspaceAppAccessChange) =>
  JSON.stringify(one) === JSON.stringify(other);

/**
 * The browsers an app drives on a connected computer (ADR 0411 §2) and the people it may ask to come to one (§10), each to
 * take back at once. Nothing for an app that has and wants none, which is most of them.
 */
export function AppBrowsers({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useChangeAppAccess(org.id, access.app.id);
  const [asking, setAsking] = useState<BrowserRow | null>(null);
  const [request, setRequest] = useState<string | null>(null);
  const change = (what: WorkspaceAppAccessChange, then: (now: WorkspaceAppAccess) => void) =>
    mutate(what, { onSuccess: then, onError: (error) => toast.show(errorText(t, error), "error") });
  const missing = [...missingBrowsers(t, access), ...missingPeople(t, access)];
  const rows = [...browserRows(t, i18n.language, access), ...askedPersonRows(t, access)];
  const taking = asking?.takesBack(access.app.name);
  if (missing.length + rows.length === 0 && !request) return null;
  return (
    <Section title={t("browser.title")}>
      <Card>
        <SettingRows>
          {missing.map((row) => (
            <SettingRow
              key={`missing ${row.title}`}
              fit
              title={softBreaks(row.title, "._")}
              status={t("workspaceApps.reads.missing")}
              value={row.asked ? t("workspaceApps.share.waiting") : undefined}
            >
              {!row.asked && !archived && (
                <Button
                  size="sm"
                  aria-label={`${t("workspaceApps.versions.ask")}: ${row.title}`}
                  loading={isPending && sameChange(variables, row.change)}
                  disabled={isPending}
                  onClick={() =>
                    change(row.change, ({ request: sent, decides }) => {
                      if (sent && decides) setRequest(sent.id);
                      else if (sent) toast.show(sentTo(t, sent.decider));
                    })
                  }
                >
                  {t("workspaceApps.versions.ask")}
                </Button>
              )}
            </SettingRow>
          ))}
          {rows.map((row) => (
            <SettingRow
              key={`${row.need} ${row.title}`}
              fit
              title={row.title}
              status={row.lines.map((line, i) => (
                <Fragment key={line}>
                  {i > 0 && <br />}
                  {softBreaks(line, "._")}
                </Fragment>
              ))}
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
