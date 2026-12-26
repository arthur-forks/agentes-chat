import { Button, EmptyState } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { AppText } from "../activity/ActivityParts";
import { AskBuilder } from "./AskBuilder";

/** An app's page that broke before it drew anything, for whoever may have it changed: how it broke, and the way to ask. */
export function BrokenPage({
  app: { id, name },
  page,
  why,
  onRetry,
  onAsked,
}: {
  app: { id: string; name: string };
  page: { route: string; version: number; test: boolean };
  why: string | null;
  onRetry: () => void;
  onAsked: (message: string) => void;
}) {
  const { t } = useTranslation();
  const title = t("workspaceApps.states.failed.title", { name });
  return (
    <div className="app-page__state">
      <div className="app-page__broke">
        <EmptyState
          size="panel"
          icon="alert"
          title={title}
          actions={
            <>
              <AskBuilder app={id} ask={{ page }} variant="primary" onAsked={onAsked} />
              <Button onClick={onRetry}>{t("common.retry")}</Button>
            </>
          }
        >
          {!why && t("workspaceApps.states.failed.line")}
        </EmptyState>
        {why && <AppText text={why} label={title} />}
      </div>
    </div>
  );
}
