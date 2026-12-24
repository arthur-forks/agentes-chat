import { useLocalSearchParams } from "expo-router";
import { AppListenerScreen } from "@/features/workspace-apps/AppListener";

/** One Listener of a Workspace app (`/app-manage/<handle or id>/listeners/<id>`, ADR 0407 §10). */
export default function AppListenerRoute() {
  const { app = "", listener = "" } = useLocalSearchParams<{ app: string; listener: string }>();
  return <AppListenerScreen key={`${app} ${listener}`} app={app} id={listener} />;
}
