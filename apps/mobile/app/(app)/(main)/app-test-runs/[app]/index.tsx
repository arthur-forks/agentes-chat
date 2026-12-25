import { useLocalSearchParams } from "expo-router";
import { TestRunsScreen } from "@/features/workspace-apps/AppTestRuns";

/** What the tests of one Version did (`/app-test-runs/<handle or id>?version=<number>`, ADR 0412 §10). */
export default function TestRunsRoute() {
  const { app = "", version = "" } = useLocalSearchParams<{ app: string; version: string }>();
  return <TestRunsScreen app={app} version={Number(version)} />;
}
