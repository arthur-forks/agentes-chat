import { useLocalSearchParams } from "expo-router";
import { AddFilesScreen } from "@/features/workspace-apps/AddFiles";

/** The files a person adds on a Workspace app's page (ADR 0415 §5). `id`: where what the page asked is held. */
export default function AddFilesRoute() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  return <AddFilesScreen id={id} />;
}
