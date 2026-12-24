import { useWorkspaceApps } from "@agenteschat/client";
import type { AppAuthor, PostingApp } from "@agenteschat/client/lib/via";
import { appPath, appRoute } from "@agenteschat/client/lib/workspace-app-address";
import { Button } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { AppLink } from "@/chat/AppLink";
import { useOrg } from "@/components/org-context";
import "../workspace-app-cards.css";

type Posted = Omit<AppAuthor, "workspace"> & { workspace: PostingApp };
/** Whether a message is a Workspace app's own (ADR 0409 §10), and not an integration's. */
export const isPosted = (app: AppAuthor | null): app is Posted => app?.workspace !== undefined;

/** An `@handle` in a post, as it is written: it calls nobody. */
export const plainHandle = (handle: string) => `@${handle}`;

/** Where the app opens for whoever reads this. Null: it was archived or deleted, or they can't use it. */
function usePostedAt({ id, workspace: { handle, archived } }: Posted): ((route?: string) => string) | null {
  const { org } = useOrg();
  const mine = useWorkspaceApps(org.id).data?.apps.some((app) => app.id === id);
  return mine && handle && !archived ? (route) => appPath(org.id, handle, route) : null;
}

/** Whose a post of a Workspace app is: its name, which opens the app for whoever can use it, and the "App" tag. A deleted one says so. */
export function PostedAppTags({ app }: { app: Posted }) {
  const { t } = useTranslation();
  const { name, workspace } = app;
  const at = usePostedAt(app);
  if (!workspace.handle) return <span className="ac-msg__name">{t("workspaceApps.posts.gone", { name })}</span>;
  return (
    <>
      {at ? (
        <AppLink
          path={at()}
          className="profile-trigger profile-trigger--name ac-msg__name"
          title={t("workspaceApps.posts.open", { name })}
        >
          {name}
        </AppLink>
      ) : (
        <span className="ac-msg__name">{name}</span>
      )}
      <span
        className="msg-reminder"
        title={t(`workspaceApps.posts.${workspace.archived ? "tipArchived" : "tip"}`, { name })}
      >
        {t("workspaceApps.posts.badge")}
      </span>
    </>
  );
}

/** The page of the app that a post leads to, for whoever can use the app. */
export function PostedAppPage({ app }: { app: Posted }) {
  const { t } = useTranslation();
  const at = usePostedAt(app);
  const route = appRoute(app.workspace.link);
  if (!at || !route) return null;
  return (
    <Button size="sm" className="wa-card__open" wrap asChild>
      <AppLink path={at(route)}>{t("workspaceApps.posts.openPage", { name: app.name })}</AppLink>
    </Button>
  );
}
