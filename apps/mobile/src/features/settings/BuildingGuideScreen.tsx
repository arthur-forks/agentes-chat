import { useBuildingGuide } from "@agenteschat/client";
import { joinNames } from "@agenteschat/client/lib/format";
import { BUILDING_GUIDE_PATH, skillBodyToRead } from "@agenteschat/client/lib/skills";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { CARD_PAD, EmptyState, GroupedHeader, GroupedList, GroupedRow, SkeletonList } from "@/ui";
import { router } from "@/ui/navigation";
import { MessageText } from "../chat/MessageText";
import { LoadFailed } from "../shared/FirstUse";
import { useDirectory } from "../shared/hooks";
import { unwrapLines } from "./logic";
import { Gap, SettingsPage } from "./parts";

/**
 * The Building guide (ADR 0409), as the web's page: the skill that comes with the server and teaches agents to write
 * Workspace apps, with nothing to change on it. The agents it loads for, what it teaches, and its topics, each a tap
 * away on this same screen (`topic`: the file).
 */
export function BuildingGuideScreen({ topic }: { topic?: string }) {
  const { t } = useTranslation();
  const { orgId } = useOrg();
  const dir = useDirectory();
  const guide = useBuildingGuide(orgId);
  const file = topic ? guide.data?.files.find(({ path }) => path === topic) : undefined;
  const title = file?.title ?? t("skills.guide.title");
  const names = (guide.data?.agentIds ?? []).map((id) => dir.agentById.get(id)?.name ?? t("channel.unknownAgent"));
  const text = file?.text ?? guide.data?.body;
  return (
    <SettingsPage title={title} subtitle={topic ? undefined : t("skills.guide.about")}>
      {guide.isLoading ? <SkeletonList rows={3} /> : null}
      {guide.isError && !guide.data ? <LoadFailed onRetry={() => void guide.refetch()} /> : null}
      {guide.isSuccess && !guide.data ? <EmptyState size="inline" title={t("skills.one.goneTitle")} /> : null}
      {guide.data && !topic ? (
        <>
          <GroupedHeader>{t("skills.one.who")}</GroupedHeader>
          <GroupedList>
            <GroupedRow label={names.length > 0 ? joinNames(names, t) : t("skills.one.nobody")} labelLines={0} />
          </GroupedList>
          <GroupedHeader>{t("skills.one.how")}</GroupedHeader>
        </>
      ) : null}
      {text ? (
        <>
          {topic ? <Gap /> : null}
          <GroupedList>
            <View style={styles.page}>
              <MessageText body={unwrapLines(skillBodyToRead(text, title))} />
            </View>
          </GroupedList>
        </>
      ) : null}
      {guide.data && !topic ? (
        <>
          <GroupedHeader>{t("skills.guide.topics")}</GroupedHeader>
          <GroupedList>
            {guide.data.files.map(({ path, title: label }) => (
              <GroupedRow
                key={path}
                label={label}
                labelLines={0}
                chevron
                onPress={() =>
                  router.push({ pathname: "/settings/skills/[id]", params: { id: BUILDING_GUIDE_PATH, topic: path } })
                }
              />
            ))}
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({ page: { padding: CARD_PAD } });
