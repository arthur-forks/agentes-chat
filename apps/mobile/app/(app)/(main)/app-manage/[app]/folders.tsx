import { useLocalSearchParams } from "expo-router";
import { AppFoldersScreen } from "@/features/workspace-apps/AppFiles";

/** The folders of a Workspace app's files, one to be downloaded (`/app-manage/<id>/folders?in=`, ADR 0415 §11). */
export default function AppFoldersRoute() {
  const { app = "", in: inside } = useLocalSearchParams<{ app: string; in?: string }>();
  return <AppFoldersScreen app={app} inside={inside || null} />;
}
