import { type ThreadInfo, useThreadMessages } from "@agenteschat/client";
import { appConversationOf } from "@agenteschat/client/lib/workspace-app-conversation";
import { Navigate } from "@tanstack/react-router";
import { ErrorState } from "@/components/Loading";
import { Main } from "@/components/Main";
import { useOrg } from "@/components/org-context";
import { ChannelSkeleton } from "@/pages/ChannelPage";

/** A link to an app's own conversation, or to a message of it: it has no page of its own, so the app opens with it. */
export function AppThread({ thread, message }: { thread: ThreadInfo; message: string | undefined }) {
  const { org } = useOrg();
  const { data, error, refetch } = useThreadMessages(org.id, thread.channelId, thread.id);
  const app = appConversationOf(data?.find(({ id }) => id === thread.id)?.meta);
  if (app)
    return (
      <Navigate
        to="/org/$orgId/app-conversation/$app"
        params={{ orgId: org.id, app: app.appId }}
        search={message ? { m: message } : {}}
        replace
      />
    );
  if (!error) return <ChannelSkeleton thread />;
  return (
    <Main>
      <ErrorState error={error} onRetry={() => void refetch()} />
    </Main>
  );
}
