import { useLocalSearchParams } from "expo-router";
import { AppNoticesScreen } from "@/features/workspace-apps/AppNotices";

/** What a Workspace app has open for me (`/app-notices/<app id>`, ADR 0409 §11). */
export default function AppNoticesRoute() {
  const { app = "" } = useLocalSearchParams<{ app: string }>();
  return <AppNoticesScreen app={app} />;
}
