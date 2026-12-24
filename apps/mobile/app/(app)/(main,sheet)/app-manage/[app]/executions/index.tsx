import { executionStateOf, haltedOnOf } from "@agenteschat/client/lib/workspace-app-activity";
import { useLocalSearchParams } from "expo-router";
import { AppExecutionsScreen, HaltedTogetherScreen } from "@/features/workspace-apps/AppExecutions";

/** A Workspace app's executions (`/app-manage/<handle or id>/executions`, ADR 0405 §11), or those that Halted together. */
export default function AppExecutionsRoute() {
  const { app = "", state, ...on } = useLocalSearchParams<Record<string, string>>();
  const halted = haltedOnOf(on);
  return halted ? (
    <HaltedTogetherScreen app={app} on={halted} />
  ) : (
    <AppExecutionsScreen app={app} state={executionStateOf(state)} />
  );
}
