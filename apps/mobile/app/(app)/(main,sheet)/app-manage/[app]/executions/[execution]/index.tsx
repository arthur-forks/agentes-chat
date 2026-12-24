import { useLocalSearchParams } from "expo-router";
import { AppExecutionScreen } from "@/features/workspace-apps/AppExecution";

/** One execution of a Workspace app (`/app-manage/<handle or id>/executions/<id>`, ADR 0405 §11). */
export default function AppExecutionRoute() {
  const { app = "", execution = "" } = useLocalSearchParams<{ app: string; execution: string }>();
  return <AppExecutionScreen key={execution} app={app} id={execution} />;
}
