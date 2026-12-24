import { useLocalSearchParams } from "expo-router";
import { LentAppScreen } from "@/features/workspace-apps/LentApps";

/** What a Workspace app holds of mine (`/lent-app/<app>`, ADR 0409 §8). */
export default function LentAppRoute() {
  const { app = "" } = useLocalSearchParams<{ app: string }>();
  return <LentAppScreen app={app} />;
}
