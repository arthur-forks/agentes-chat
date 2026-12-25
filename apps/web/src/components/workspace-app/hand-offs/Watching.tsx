import { useApi, type WorkspaceAppExecution } from "@agenteschat/client";
import { heldLine, useBrowserSight } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { Button, Card, Dialog, DialogBody, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { BrowserStage } from "./BrowserStage";

/**
 * The browsers an execution has open (ADR 0411 §10): which computer each is on, who has it and since when, and for whoever
 * may, what it shows. `watch`: the one that is watched.
 */
export function OpenBrowsers({
  execution: { app, browsers = [], watch: mayWatch },
  watch,
  onWatch,
}: {
  execution: WorkspaceAppExecution;
  watch: string | undefined;
  onWatch: (visit: string | undefined) => void;
}) {
  const { t, i18n } = useTranslation();
  const watched = mayWatch && watch;
  const held = browsers.find(({ id }) => id === watch);
  if (browsers.length === 0 && !watched) return null;
  return (
    <>
      {browsers.length > 0 && (
        <Section title={t("browser.title")}>
          <Card>
            <SettingRows>
              {browsers.map((one) => (
                <SettingRow key={one.id} fit title={one.computer} status={heldLine(t, i18n.language, one) ?? undefined}>
                  {mayWatch && (
                    <Button
                      size="sm"
                      icon="eye"
                      aria-label={`${t("browser.card.watch")}: ${one.computer}`}
                      onClick={() => onWatch(one.id)}
                    >
                      {t("browser.card.watch")}
                    </Button>
                  )}
                </SettingRow>
              ))}
            </SettingRows>
          </Card>
        </Section>
      )}
      {watched && (
        <Dialog
          open
          size="xl"
          onOpenChange={(open) => !open && onWatch(undefined)}
          title={t("browser.live.watching", { name: app.name })}
          description={(held && heldLine(t, i18n.language, held)) || held?.computer}
          closeLabel={t("common.close")}
        >
          <DialogBody>
            <Watched app={app} visit={watched} />
          </DialogBody>
        </Dialog>
      )}
    </>
  );
}

/** One browser, view only. */
function Watched({ app, visit }: { app: WorkspaceAppExecution["app"]; visit: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const sight = useBrowserSight(visit, (not) => api.workspaceApps.lookAtVisit(org.id, app.id, visit, not));
  if (sight.over) return <EmptyState title={t("browser.live.ended", { name: app.name })} />;
  return <BrowserStage sight={sight} app={app.name} />;
}
