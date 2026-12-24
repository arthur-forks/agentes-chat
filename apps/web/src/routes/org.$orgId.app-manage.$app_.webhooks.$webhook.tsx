import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AppWebhookPage } from "@/components/workspace-app/webhooks/AppWebhookPage";

/** One address outside services call a Workspace app at (ADR 0406 §10). */
export const Route = createFileRoute("/org/$orgId/app-manage/$app_/webhooks/$webhook")({
  component: function Page() {
    const { app, webhook } = Route.useParams();
    return (
      <Main>
        <AppWebhookPage key={`${app} ${webhook}`} app={app} webhook={webhook} />
      </Main>
    );
  },
});
