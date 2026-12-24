import type { WorkspaceAppAccount } from "@agenteschat/client";
import { Button } from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";

/** To the conversation with whoever an account is asked of. */
export function AskFor({ ask, size }: { ask: NonNullable<WorkspaceAppAccount["ask"]>; size?: "sm" }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return (
    <Button size={size} wrap asChild>
      <Link to="/org/$orgId/dm/person/$userId" params={{ orgId: org.id, userId: ask.id }}>
        {t("workspaceApps.reach.ask", { name: ask.name })}
      </Link>
    </Button>
  );
}
