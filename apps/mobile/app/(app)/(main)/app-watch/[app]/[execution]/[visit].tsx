import { useLocalSearchParams } from "expo-router";
import { AppWatchScreen } from "@/features/workspace-apps/HandOff";

/** What an app's browser shows, view only (`/app-watch/<app>/<execution>/<visit>`, ADR 0411 §10). */
export default function AppWatchRoute() {
  const {
    app = "",
    execution = "",
    visit = "",
  } = useLocalSearchParams<Record<"app" | "execution" | "visit", string>>();
  return <AppWatchScreen app={app} execution={execution} visit={visit} />;
}
