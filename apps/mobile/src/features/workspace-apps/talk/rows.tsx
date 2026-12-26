import { type AppMessageRef, type Message, useAppConversation } from "@agenteschat/client";
import {
  appFixErrors,
  appPlaceWords,
  appReadersLine,
  appRefWords,
} from "@agenteschat/client/lib/workspace-app-conversation";
import { useTranslation } from "react-i18next";
import { ScrollView, StyleSheet, View } from "react-native";
import { Icon, Pressable, Text, TOUCH } from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { ComposerQuote } from "../../chat/QuoteLine";
import { useRowDirectory, useRowMeId } from "../../chat/row-data";
import { appPageHref, appTestHref } from "../../links/logic";
import { useColors, useOrgId } from "../../shared/hooks";
import { MONO } from "../../shared/parts";

/*
 * What the chat draws of an app's own conversation (ADR 0412 §12). The words of an element and the errors of a page are
 * the app's, so they only ever show as text. Light on purpose: every conversation loads them.
 */

/** The line's height: 12 above and below make the 44 a finger needs. */
const LINE = 20;
/** Of a long error, what stands in the conversation: the rest scrolls. */
const ERRORS_H = 160;

/** The page and its Version, where a reply's quote stands. Its × leaves both out. */
export function AppQuote({ appRef, onDrop }: { appRef: AppMessageRef; onDrop: () => void }) {
  const { t } = useTranslation();
  const { route, version } = appPlaceWords(t, appRef);
  return (
    <ComposerQuote
      title={route ?? version ?? appRef.name}
      {...(route && version ? { words: version } : {})}
      cancelLabel={t("workspaceApps.talk.dropPage")}
      onCancel={onDrop}
    />
  );
}

/** The line over a message about the app's page: a press opens the app there. */
export function MessageAppAbout({ appRef, end = false }: { appRef: AppMessageRef; end?: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const { what, where } = appRefWords(t, appRef);
  const { appId, route, version, test } = appRef;
  return (
    <Pressable
      onPress={() => router.push(test && version ? appTestHref(appId, version, route) : appPageHref(appId, route))}
      accessibilityRole="button"
      accessibilityLabel={t("workspaceApps.talk.show", { what: [what, where].filter(Boolean).join(" · ") })}
      hitSlop={{ top: (TOUCH - LINE) / 2, bottom: (TOUCH - LINE) / 2 }}
      style={({ pressed }) => [styles.line, end && styles.end, pressed && styles.pressed]}
    >
      <Icon name={appRef.mark ? "comment" : "apps"} size={13} color={c.faint} />
      <Text variant="caption" tone="ink2" numberOfLines={1} style={styles.what}>
        {what}
      </Text>
      <Text variant="caption" tone="faint" numberOfLines={1} style={styles.where}>
        {where}
      </Text>
    </Pressable>
  );
}

/** Under what "Ask the builder to fix it" posted: the errors that went with it, in the words of the app's code. */
export function AppFixErrors({ message, end = false }: { message: Pick<Message, "meta">; end?: boolean }) {
  const { t } = useTranslation();
  const c = useColors();
  const errors = appFixErrors(message.meta);
  if (errors.length === 0) return null;
  return (
    <View style={[styles.errors, end && styles.end]}>
      <Text variant="caption" tone="muted">
        {t("workspaceApps.talk.failed")}
      </Text>
      <ScrollView nestedScrollEnabled style={[styles.said, { backgroundColor: c.sunken }]}>
        <Text selectable variant="footnote" style={[styles.mono, { color: c.ink2 }]}>
          {errors.join("\n\n")}
        </Text>
      </ScrollView>
    </View>
  );
}

/** At the conversation's top: whom a message that names nobody goes to, and who reads it all. */
export function AppTalkTop({ appId }: { appId: string }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const meId = useRowMeId();
  const dir = useRowDirectory();
  const { talk } = useAppConversation(orgId, appId, { reads: true, open: false });
  if (!talk) return <View style={styles.topRoom} />;
  const { builder } = talk;
  return (
    <View style={styles.top}>
      <Icon name="agent" size={13} color={c.faint} />
      <Text variant="caption" tone="faint" style={styles.topWords}>
        {builder ? t("workspaceApps.talk.builder", { name: builder.name }) : t("workspaceApps.talk.noBuilder")}{" "}
        {appReadersLine(t, talk, meId ?? "", (id) => dir.nameOf({ type: "person", id }))}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: "row", alignItems: "center", gap: SPACE[1], minHeight: LINE, maxWidth: "100%" },
  end: { alignSelf: "flex-end" },
  pressed: { opacity: 0.6 },
  what: { flexShrink: 0, maxWidth: "60%", fontWeight: "600" },
  where: { flexShrink: 1 },
  errors: { gap: SPACE[1], marginTop: SPACE[2], maxWidth: "100%" },
  said: { maxHeight: ERRORS_H, borderRadius: 12, paddingHorizontal: SPACE[3], paddingVertical: SPACE[2] },
  mono: { fontFamily: MONO },
  top: {
    flexDirection: "row",
    gap: SPACE[2],
    paddingHorizontal: SPACE[4],
    paddingTop: SPACE[2],
    paddingBottom: SPACE[1],
  },
  topWords: { flex: 1 },
  topRoom: { height: 40 },
});
