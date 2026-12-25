import { useHandOffActs, type WorkspaceAppHandOff } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { handOffWords, looksAfter, mayWatch } from "@agenteschat/client/lib/workspace-app-hand-offs";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { useOrg } from "@/providers/org";
import { Button, Text, useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { CHAT_CARD_EDGES, SPACE } from "@/ui/rhythm";
import { useCardTop, useMessageCardFrame } from "../chat/look";
import { appExecutionHref, appHandOffHref, appWatchHref } from "../links/logic";
import { useMeId, useNow } from "../shared/hooks";

/** What it says of one, and whether it may be taken: read again as its time runs out. */
export function useHandOffWords(handOff: WorkspaceAppHandOff) {
  const { t, i18n } = useTranslation();
  const meId = useMeId() ?? "";
  const now = useNow();
  return handOffWords(t, i18n.language, handOff, { meId, late: Date.parse(handOff.dueAt) <= now });
}

/**
 * A page of an app's browser that waits for somebody of the channel (ADR 0411 §10), as on the web: what it waits for, on
 * which computer and until when, and once it is over how it ended. Whoever takes it goes to the page itself.
 */
export function HandOffCard({ handOff }: { handOff: WorkspaceAppHandOff }) {
  const { t } = useTranslation();
  const { orgId, org } = useOrg();
  const meId = useMeId() ?? "";
  const toast = useToast();
  const cardTop = useCardTop();
  const frame = useMessageCardFrame();
  const edges = CHAT_CARD_EDGES[frame.bubble ? "bubbles" : "lines"];
  const { mutate, isPending } = useHandOffActs(orgId, handOff.id);
  const { title, where, now, waits } = useHandOffWords(handOff);
  const { id, app, executionId, visitId, state, controller } = handOff;
  const isMine = state === "held" && controller?.id === meId;
  const goes = (label: string, to: Parameters<typeof router.push>[0], variant: "primary" | "secondary") => (
    <Button variant={variant} size="card" label={label} disabled={isPending} onPress={() => router.push(to)} />
  );
  const lines = [handOff.doing, where, now].filter((line) => line !== null);
  return (
    <View style={[styles.card, frame.style, { paddingHorizontal: edges.x, paddingVertical: edges.y }, cardTop]}>
      <View accessible accessibilityLabel={[title, ...lines].join(". ")} style={styles.said}>
        <Text variant="cardTitle">{title}</Text>
        {lines.map((line, i) => (
          <Text key={line} variant={i === 0 ? "small" : "footnote"} tone={i === 0 ? "ink" : "ink2"}>
            {line}
          </Text>
        ))}
      </View>
      {waits ? (
        <Button
          variant="primary"
          size="card"
          label={t("desktop.takeover")}
          loading={isPending}
          onPress={() =>
            mutate("take", {
              onSuccess: () => router.push(appHandOffHref(id)),
              onError: (error) => toast({ title: errorText(t, error), icon: "x" }),
            })
          }
        />
      ) : null}
      {isMine ? goes(t("browser.card.continue"), appHandOffHref(id), "primary") : null}
      {(waits || state === "held") && !isMine && mayWatch(org, meId, app)
        ? goes(t("browser.card.watch"), appWatchHref(app.handle, executionId, visitId), "secondary")
        : null}
      {looksAfter(org, meId, app)
        ? goes(t("workspaceApps.activity.execution.one"), appExecutionHref(app.handle, executionId), "secondary")
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  // As every card in a message.
  card: { borderRadius: 20, gap: SPACE[3] },
  said: { gap: SPACE[1] },
});
