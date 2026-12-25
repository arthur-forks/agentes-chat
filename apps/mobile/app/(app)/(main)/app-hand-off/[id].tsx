import { useLocalSearchParams } from "expo-router";
import { AppHandOffScreen } from "@/features/workspace-apps/HandOff";

/** A page of an app's browser that waits for a person (`/app-hand-off/<id>`, ADR 0411 §10). */
export default function AppHandOffRoute() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  return <AppHandOffScreen id={id} />;
}
