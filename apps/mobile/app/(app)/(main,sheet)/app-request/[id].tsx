import { useLocalSearchParams } from "expo-router";
import { AppRequestScreen, AppRequestSkillScreen } from "@/features/workspace-apps/AppRequest";

/** What a Workspace app asks to reach (`/app-request/<id>`, ADR 0401 §4). `?skill=`: one of its App skills, to read. */
export default function AppRequestRoute() {
  const { id = "", skill } = useLocalSearchParams<{ id: string; skill?: string }>();
  return skill ? <AppRequestSkillScreen id={id} skill={skill} /> : <AppRequestScreen id={id} />;
}
