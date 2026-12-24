import { useLocalSearchParams } from "expo-router";
import { AppScheduleScreen } from "@/features/workspace-apps/AppSchedule";

/** One schedule of a Workspace app (`/app-manage/<handle or id>/schedules/<name>`, ADR 0406 §10). */
export default function AppScheduleRoute() {
  const { app = "", schedule = "" } = useLocalSearchParams<{ app: string; schedule: string }>();
  return <AppScheduleScreen key={`${app} ${schedule}`} app={app} schedule={schedule} />;
}
