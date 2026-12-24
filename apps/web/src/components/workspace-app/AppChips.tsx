import type { WorkspaceAppEntry } from "@agenteschat/client";
import { Chip } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";

/** What a listed app is, after its name: "Draft", "Paused" and that I muted it. */
export function AppChips({
  app: { draft, state, muted },
}: {
  app: Pick<WorkspaceAppEntry, "draft" | "state" | "muted">;
}) {
  const { t } = useTranslation();
  return (
    <>
      {draft && (
        <Chip tone="neutral" title={t("workspaceApps.draftLine")}>
          {t("workspaceApps.draft")}
        </Chip>
      )}
      {state === "paused" && (
        <Chip tone="neutral" icon="pause">
          {t("workspaceApps.paused")}
        </Chip>
      )}
      {muted && (
        <Chip tone="neutral" icon="mute">
          {t("workspaceApps.notices.muted")}
        </Chip>
      )}
    </>
  );
}
