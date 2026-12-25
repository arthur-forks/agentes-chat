import { useLocalSearchParams } from "expo-router";
import { AppTestScreen } from "@/features/workspace-apps/AppTestScreen";

/** A Version's page opened as a test (`/app-tests/<handle or id>/<number>?route=<where in the app>`, ADR 0412 §9). */
export default function AppTestRoute() {
  const { app = "", version = "", route } = useLocalSearchParams<{ app: string; version: string; route?: string }>();
  return <AppTestScreen key={`${app} ${version}`} app={app} version={Number(version)} at={route} />;
}
