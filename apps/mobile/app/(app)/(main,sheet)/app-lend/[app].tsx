import { useLocalSearchParams } from "expo-router";
import { LendingScreen } from "@/features/workspace-apps/Lending";

/** What a Workspace app asks of the person's own (`/app-lend/<app id>`, ADR 0409 §8). `?account=`: that one alone. */
export default function AppLendRoute() {
  const { app = "", account } = useLocalSearchParams<{ app: string; account?: string }>();
  return <LendingScreen app={app} only={account} />;
}
