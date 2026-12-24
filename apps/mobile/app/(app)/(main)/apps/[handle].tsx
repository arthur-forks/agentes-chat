import { useLocalSearchParams } from "expo-router";
import { AppScreen } from "@/features/workspace-apps/AppScreen";

/** A Workspace app (ADR 0410): `/apps/<handle or id>?route=<where in the app>`. */
export default function AppRoute() {
  const { handle, route } = useLocalSearchParams<{ handle: string; route?: string }>();
  return <AppScreen key={handle} app={handle} at={route} />;
}
