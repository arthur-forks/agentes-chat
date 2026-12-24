import { useLocalSearchParams } from "expo-router";
import { AppFileScreen } from "@/features/workspace-apps/AppFile";

/** A file a Workspace app's page showed, opened in the product's own viewer (ADR 0415 §6). `id`: where it is held. */
export default function AppFileRoute() {
  const { id = "" } = useLocalSearchParams<{ id: string }>();
  return <AppFileScreen id={id} />;
}
