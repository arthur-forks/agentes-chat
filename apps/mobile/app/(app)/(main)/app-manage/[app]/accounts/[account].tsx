import { useLocalSearchParams } from "expo-router";
import { AccountKeysScreen } from "@/features/workspace-apps/AccountKeys";

/** Many accounts of one kind that a Workspace app keeps (`/app-manage/<id>/accounts/<name>`, ADR 0408 §8). */
export default function AccountKeysRoute() {
  const { app = "", account = "" } = useLocalSearchParams<{ app: string; account: string }>();
  return <AccountKeysScreen app={app} account={account} />;
}
