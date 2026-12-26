import { useLocalSearchParams } from "expo-router";
import { AppScreen } from "@/features/workspace-apps/AppScreen";

/**
 * A Workspace app (ADR 0410): `/apps/<handle or id>?route=<where in the app>`, with its own
 * conversation over it (ADR 0412 §12) at the message `talk` names, or as it stands ("open").
 */
export default function AppRoute() {
  const { handle, route, talk } = useLocalSearchParams<{ handle: string; route?: string; talk?: string }>();
  return <AppScreen key={handle} app={handle} at={route} talk={talk} />;
}
