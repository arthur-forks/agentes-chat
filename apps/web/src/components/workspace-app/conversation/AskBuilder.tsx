import { useAppConversation, useAskBuilderToFix, type WorkspaceAppFixAsk } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { Button, EmptyState } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { AppText } from "../activity/ActivityParts";

/** The agent that builds an app now, for whoever reads the app's own conversation, and while the app may change. `app`: null, and nothing is asked. */
export function useAppBuilder(app: string | null) {
  const { org } = useOrg();
  const { talk } = useAppConversation(org.id, app ?? "", { reads: app !== null, open: false });
  return talk && !talk.isArchived ? talk.builder : null;
}

/**
 * "Ask Iris to fix it" (ADR 0412 §13): a press posts in the app's own conversation, as the person, with what failed.
 * `app`: the app's id. Nothing where the person doesn't read that conversation, or no agent builds the app now.
 */
export function AskBuilder({
  app,
  ask,
  variant,
  size,
  onAsked,
}: {
  app: string;
  ask: WorkspaceAppFixAsk;
  variant?: "primary";
  size?: "sm";
  /** `message`: the one it posted. */
  onAsked: (message: string) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const builder = useAppBuilder(app);
  const fix = useAskBuilderToFix(org.id, app);
  if (!builder) return null;
  return (
    <Button
      variant={variant}
      size={size}
      loading={fix.isPending}
      // Once is enough for one failure: the builder has it by then.
      disabled={fix.isSuccess}
      onClick={() =>
        fix.mutate(ask, {
          onSuccess: ({ id }) => onAsked(id),
          onError: (error) => toast.show(errorText(t, error), "error"),
        })
      }
    >
      {t("workspaceApps.test.askBuilder", { name: builder.name })}
    </Button>
  );
}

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
