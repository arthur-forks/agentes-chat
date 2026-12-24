import { useLocalSearchParams } from "expo-router";
import { AppAccessScreen } from "@/features/workspace-apps/AppAccess";

/** Who may use a Workspace app (`/app-access/<app id>`, ADR 0401 §3). */
export default function AppAccessRoute() {
  const { app = "" } = useLocalSearchParams<{ app: string }>();
  return <AppAccessScreen app={app} />;
}
