import { useLocalSearchParams } from "expo-router";
import { AppWebhookScreen } from "@/features/workspace-apps/AppWebhook";

/** One webhook of a Workspace app (`/app-manage/<handle or id>/webhooks/<name>`, ADR 0406 §10). */
export default function AppWebhookRoute() {
  const { app = "", webhook = "" } = useLocalSearchParams<{ app: string; webhook: string }>();
  // Another webhook of the same route starts with its address hidden.
  return <AppWebhookScreen key={`${app} ${webhook}`} app={app} webhook={webhook} />;
}
