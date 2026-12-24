import type { WorkspaceAppEntry } from "@agenteschat/client";
import { Chip } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";

/** What a listed app is, after its name: "Draft", and "Paused" or "Archived". */
export function AppChips({ app: { draft, state } }: { app: Pick<WorkspaceAppEntry, "draft" | "state"> }) {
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
      {state === "archived" && (
        <Chip tone="neutral" icon="archiveBox">
          {t("workspaceApps.archived")}
        </Chip>
      )}
    </>
  );
}
