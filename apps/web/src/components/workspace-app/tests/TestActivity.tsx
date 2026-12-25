import { useWorkspaceAppExecutions } from "@agenteschat/client";
import { Button, List, Section } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { ExecutionRow } from "../activity/ActivityParts";
import { TestRuns } from "./TestRuns";

/** What the tests of an app's Versions did (ADR 0412 §10): each run, and the executions that those started. */
export function TestActivity({ app }: { app: string }) {
  return (
    <div className="app-tools">
      <TestRuns app={app} />
      <Executions app={app} />
    </div>
  );
}

function Executions({ app }: { app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const list = useWorkspaceAppExecutions(org.id, { app, tests: "all" });
  const rows = list.data?.pages.flatMap((page) => page.executions) ?? [];
  if (rows.length === 0) return null;
  return (
    <Section title={t("workspaceApps.activity.executions")}>
      <List role="list">
        {rows.map(({ app: its, ...line }) => (
          <ExecutionRow key={line.id} app={its} line={line} />
        ))}
      </List>
      {list.hasNextPage && (
        <Button className="app-ver__more" loading={list.isFetchingNextPage} onClick={() => void list.fetchNextPage()}>
          {t("workspaceApps.activity.list.older")}
        </Button>
      )}
    </Section>
  );
}
