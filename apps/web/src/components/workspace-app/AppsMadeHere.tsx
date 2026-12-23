import { useWorkspaceAppAccess, type WorkspaceAppWithTools } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { accessText } from "@agenteschat/client/lib/workspace-app-reach";
import { AppMark, Button, Card, Icon, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { StoreBack, StoreItemOpen } from "@/components/ConnectorCatalog";
import { ErrorState, LoadingList } from "@/components/Loading";
import { AppTools } from "./AppTools";
import { ReachRequest, useReachNames } from "./ReachRequest";
import { ShareApp } from "./ShareApp";

/** What says that an app of the list is open: `?service=app:<id>`. */
const OPENS = "app:";
export const appOfService = (service: string | undefined) =>
  service?.startsWith(OPENS) ? service.slice(OPENS.length) : null;

/** The workspace's own apps, in Settings › Apps, each opening its tools. */
export function AppsMadeHere({ apps, onOpen }: { apps: WorkspaceAppWithTools[]; onOpen: (service: string) => void }) {
  const { t } = useTranslation();
  return (
    <section className="store-sec" aria-labelledby="sec-made">
      <div className="store-sec__head">
        <h3 id="sec-made">{t("workspaceApps.made")}</h3>
      </div>
      <ul className="store-list">
        {apps.map((app) => (
          <li key={app.id} className="store-item store-item--link">
            <StoreItemOpen onClick={() => onOpen(`${OPENS}${app.id}`)}>
              <AppMark color={workspaceAppColor(app.id)} name={app.name} />
              <span className="store-item__text">
                <b className="ac-captop">{app.name}</b>
                <small>{aboutApp(t("workspaceApps.tools.offeredOf", offeredOf(app)), app)}</small>
              </span>
            </StoreItemOpen>
            <Icon name="chevronRight" size={16} className="store-item__chev" />
          </li>
        ))}
      </ul>
    </section>
  );
}

const offeredOf = ({ offered, tools: total }: WorkspaceAppWithTools) => ({ offered, total });
const aboutApp = (offered: string, { ownerName, tools }: WorkspaceAppWithTools) =>
  [ownerName, tools > 0 && offered].filter(Boolean).join(" · ");

/** One of them, open. */
export function AppMadeHere({ orgId, app, onBack }: { orgId: string; app: WorkspaceAppWithTools; onBack: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="store-page">
      <StoreBack onBack={onBack} />
      <div className="store-page__head">
        <span className="store-page__icon">
          <AppMark color={workspaceAppColor(app.id)} name={app.name} />
        </span>
        <div className="store-page__title">
          <h3>{app.name}</h3>
          <p>{[app.ownerName, t("workspaceApps.oneOf")].filter(Boolean).join(" · ")}</p>
        </div>
      </div>
      <div className="app-tools">
        <WhoCanUse orgId={orgId} app={app} />
        <AppTools orgId={orgId} app={app.id} />
      </div>
    </div>
  );
}

/** Whom the app is open to, and what it asks now. */
function WhoCanUse({ orgId, app }: { orgId: string; app: WorkspaceAppWithTools }) {
  const { t } = useTranslation();
  const names = useReachNames();
  const [sharing, setSharing] = useState(false);
  const { data: access, error, refetch } = useWorkspaceAppAccess(orgId, app.id);
  if (!access)
    return error ? (
      <ErrorState error={error} onRetry={() => void refetch()} />
    ) : (
      <LoadingList count={1} avatar={false} />
    );
  return (
    <Section title={t("workspaceApps.share.who")}>
      <Card>
        <SettingRows>
          <SettingRow title={accessText(t, access, names)}>
            <Button size="sm" onClick={() => setSharing(true)}>
              {t("workspaceApps.share.open")}
            </Button>
          </SettingRow>
        </SettingRows>
      </Card>
      {access.request && <ReachRequest id={access.request.id} wide />}
      {sharing && <ShareApp app={app.id} name={app.name} onClose={() => setSharing(false)} />}
    </Section>
  );
}
