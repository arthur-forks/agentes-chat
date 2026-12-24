import { executionStateOf } from "@agenteschat/client/lib/workspace-app-activity";
import { useLocalSearchParams } from "expo-router";
import { EveryExecutionScreen } from "@/features/workspace-apps/AppExecutions";

/** Every Workspace app's executions, for whoever manages the workspace's apps (`/app-executions`, ADR 0405 §11). */
export default function EveryExecutionRoute() {
  const { state } = useLocalSearchParams<{ state?: string }>();
  return <EveryExecutionScreen state={executionStateOf(state)} />;
}
