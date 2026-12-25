import { useLocalSearchParams } from "expo-router";
import { TestRunScreen } from "@/features/workspace-apps/AppTestRuns";

/** One Test run of a Workspace app (`/app-test-runs/<handle or id>/<id>`, ADR 0412 §10). */
export default function TestRunRoute() {
  const { app = "", run = "" } = useLocalSearchParams<{ app: string; run: string }>();
  return <TestRunScreen key={run} app={app} id={run} />;
}
