import { useLocalSearchParams } from "expo-router";
import { AppToolsScreen } from "@/features/workspace-apps/AppTools";

/** A Workspace app's tools for agents (`/connectors/made/<app id>`, ADR 0409), pushed from its row in Apps. */
export default function AppToolsRoute() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <AppToolsScreen app={id ?? ""} />;
}
