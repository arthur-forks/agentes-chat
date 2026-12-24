import { useLocalSearchParams } from "expo-router";
import { AppManageScreen } from "@/features/workspace-apps/AppManage";

/** Where a Workspace app is looked after (`/app-manage/<handle or id>`, ADR 0401 §5). */
export default function AppManageRoute() {
  const { app = "" } = useLocalSearchParams<{ app: string }>();
  return <AppManageScreen app={app} />;
}
