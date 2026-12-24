import { useWorkspaceApps } from "@agenteschat/client";
import type { AppAuthor } from "@agenteschat/client/lib/via";
import { appRoute } from "@agenteschat/client/lib/workspace-app-address";
import { useTranslation } from "react-i18next";
import { Button } from "@/ui";
import { router } from "@/ui/navigation";
import { appPageHref } from "../links/logic";
import { useRowOrgId } from "./row-data";

/** The handle the app behind a post opens at, for whoever reads it: null when it is gone, or they can't use it. */
export function usePostedAt({ id, workspace }: AppAuthor): string | null {
  const mine = useWorkspaceApps(useRowOrgId()).data?.apps.some((app) => app.id === id);
  return mine && workspace?.handle && !workspace.archived ? workspace.handle : null;
}

/** The page of the app that a post leads to (ADR 0409 §10), as on the web. */
export function PostedAppPage({ app }: { app: AppAuthor }) {
  const { t } = useTranslation();
  const at = usePostedAt(app);
  const route = appRoute(app.workspace?.link);
  if (!at || !route) return null;
  return (
    <Button
      variant="secondary"
      size="card"
      wrap
      label={t("workspaceApps.posts.openPage", { name: app.name })}
      onPress={() => router.push(appPageHref(at, route))}
    />
  );
}
