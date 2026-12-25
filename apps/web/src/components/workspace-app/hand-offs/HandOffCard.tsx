import { useHandOffActs, type WorkspaceAppHandOff } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { handOffWords, looksAfter, mayWatch } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { Button } from "@agenteschat/ui";
import { Link, useNavigate } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { RequestNote, useExpired } from "@/components/RequestCard";
import { useToast } from "@/lib/toast";

/**
 * A page of an app's browser that waits for somebody of the channel (ADR 0411 §10): what it waits for, on which computer
 * and until when, and once it is over how it ended. Whoever takes it goes to the page itself.
 */
export function HandOffCard({ handOff }: { handOff: WorkspaceAppHandOff }) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const toast = useToast();
  const navigate = useNavigate();
  const { mutate, isPending } = useHandOffActs(org.id, handOff.id);
  const late = useExpired(handOff.state === "waiting" ? handOff.dueAt : null);
  const { title, where, now, waits } = handOffWords(t, i18n.language, handOff, { meId: me.user.id, late });
  const { id, app, executionId: execution, visitId } = handOff;
  const page = { to: "/org/$orgId/app-hand-offs/$handOff", params: { orgId: org.id, handOff: id } } as const;
  const run = { to: "/org/$orgId/app-manage/$app/executions/$execution" } as const;
  const its = { orgId: org.id, app: app.handle, execution };
  const isMine = handOff.state === "held" && handOff.controller?.id === me.user.id;
  const isOpen = waits || handOff.state === "held";
  const actions = [
    waits && (
      <Button
        key="take"
        size="sm"
        variant="primary"
        loading={isPending}
        onClick={() =>
          mutate("take", {
            onSuccess: () => void navigate(page),
            onError: (error) => toast.show(errorText(t, error), "error"),
          })
        }
      >
        {t("desktop.takeover")}
      </Button>
    ),
    isMine && (
      <Button key="page" size="sm" variant="primary" asChild>
        <Link {...page}>{t("browser.card.continue")}</Link>
      </Button>
    ),
    isOpen && !isMine && mayWatch(org, me.user.id, app) && (
      <Button key="watch" size="sm" asChild>
        <Link {...run} params={its} search={{ watch: visitId }}>
          {t("browser.card.watch")}
        </Link>
      </Button>
    ),
    looksAfter(org, me.user.id, app) && (
      <Button key="run" size="sm" asChild>
        <Link {...run} params={its}>
          {t("workspaceApps.activity.execution.one")}
        </Link>
      </Button>
    ),
  ].filter(Boolean);
  return (
    <RequestNote
      title={title}
      actions={actions.length > 0 ? actions : undefined}
      details={[where, now].filter(Boolean).join(" · ")}
    >
      {handOff.doing}
    </RequestNote>
  );
}
