import { useLocalSearchParams } from "expo-router";
import { RecordSoundScreen } from "@/features/workspace-apps/RecordSound";

/** What a person records on a Workspace app's page (ADR 0415 §5). `id`: where what the page asked is held. */
export default function RecordSoundRoute() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  return <RecordSoundScreen id={id} />;
}
