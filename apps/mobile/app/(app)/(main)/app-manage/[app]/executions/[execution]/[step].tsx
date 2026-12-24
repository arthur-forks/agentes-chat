import { useLocalSearchParams } from "expo-router";
import { AppStepScreen } from "@/features/workspace-apps/AppExecution";

/** One Step of an execution (`/app-manage/<handle or id>/executions/<id>/<step>`, ADR 0405 §11). */
export default function AppStepRoute() {
  const { app = "", execution = "", step = "" } = useLocalSearchParams<Record<"app" | "execution" | "step", string>>();
  return <AppStepScreen app={app} execution={execution} id={step} />;
}
