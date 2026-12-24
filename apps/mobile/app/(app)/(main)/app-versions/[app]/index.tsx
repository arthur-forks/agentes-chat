import { useLocalSearchParams } from "expo-router";
import { AppVersionsScreen } from "@/features/workspace-apps/AppVersions";

/** A Workspace app's Versions (`/app-versions/<handle>`, ADR 0403 §6). */
export default function AppVersionsRoute() {
  const { app = "" } = useLocalSearchParams<{ app: string }>();
  return <AppVersionsScreen app={app} />;
}
