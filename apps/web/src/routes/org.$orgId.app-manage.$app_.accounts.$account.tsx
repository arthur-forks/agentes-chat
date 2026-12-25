import { createFileRoute } from "@tanstack/react-router";
import { Main } from "@/components/Main";
import { AccountKeysPage } from "@/components/workspace-app/AccountKeysPage";

/** The accounts of one kind that a Workspace app keeps by keys of its own (ADR 0408 §7). */
export const Route = createFileRoute("/org/$orgId/app-manage/$app_/accounts/$account")({
  component: function Page() {
    const { app, account } = Route.useParams();
    return (
      <Main>
        <AccountKeysPage key={`${app} ${account}`} app={app} account={account} />
      </Main>
    );
  },
});
