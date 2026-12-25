import { appTabOf } from "@agenteschat/client/lib/workspace-app-manage";
import { useLocalSearchParams } from "expo-router";
import { AppManageTabScreen } from "@/features/workspace-apps/AppManage";
import { AppVersionsScreen } from "@/features/workspace-apps/AppVersions";

/** One side of a Workspace app's manage page (`/app-manage/<handle or id>/<tab>`, ADR 0401 §5). */
export default function AppManageTabRoute() {
  const { app = "", tab, of } = useLocalSearchParams<{ app: string; tab: string; of?: string }>();
  const side = appTabOf(tab);
  return side === "versions" ? (
    <AppVersionsScreen app={app} />
  ) : (
    <AppManageTabScreen app={app} tab={side} tests={of === "tests"} />
  );
}
