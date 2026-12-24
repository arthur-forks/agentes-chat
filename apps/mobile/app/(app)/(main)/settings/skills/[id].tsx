import { BUILDING_GUIDE_PATH } from "@agenteschat/client/lib/skills";
import { useLocalSearchParams } from "expo-router";
import { BuildingGuideScreen } from "@/features/settings/BuildingGuideScreen";
import { SkillScreen } from "@/features/settings/SkillsScreen";

/** A skill of the library (`id`), or the Building guide and its `topic`, pushed over Skills. */
export default function SettingsSkillRoute() {
  const { id, topic } = useLocalSearchParams<{ id: string; topic?: string }>();
  return id === BUILDING_GUIDE_PATH ? <BuildingGuideScreen topic={topic} /> : <SkillScreen id={id ?? ""} />;
}
