import { useAppPicks } from "@agenteschat/client/lib/app-picker";
import { asRecorded, type Recorded, recordingAsk, recordingName } from "@agenteschat/client/lib/app-recorder";
import { File } from "expo-file-system";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import { Button, EmptyState, GroupedList, GroupedRow, Notice, Text } from "@/ui";
import { COMPOSER_FIELD } from "@/ui/Composer";
import { uploadPart } from "../files/upload-part";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { useColors, useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { useVoiceTake } from "../voice/useVoiceTake";
import { INSET, isTakeWhole, VoiceTakeBar } from "../voice/VoiceTakeBar";
import { PickedRow } from "./PickedRow";
import { type HeldRecord, heldRecord, letGo } from "./page-files";

const M4A = "audio/mp4";

/**
 * What a person says to an app from its page (ADR 0415 §5), the web's dialog as a screen over it, with the chat's own
 * recorder. The microphone opens as they press "Record" here, and not on the page, which may call its button anything.
 * Nothing is sent, and the page learns nothing, before they add it.
 */
export function RecordSoundScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const [held] = useState(() => heldRecord(id));
  if (held) return <Recording id={id} held={held} />;
  // Opened again after the app was closed: the page that asked is gone.
  return (
    <SettingsPage title="">
      <EmptyState size="inline" title={t("errors.said.gone")} />
    </SettingsPage>
  );
}

function Recording({ id, held: { app, folder, done } }: { id: string; held: HeldRecord }) {
  const { t } = useTranslation();
  const c = useColors();
  const orgId = useOrgId();
  const [ask] = useState(() => recordingAsk(folder));
  const kept = useRef<(Recorded & { file: File })[]>([]);
  const picks = useAppPicks(orgId, app.id, ask, (files, isCanceled) => {
    letGo(id);
    done(asRecorded(files, kept.current));
    // Whatever cancels leaves this screen by itself.
    if (isCanceled) return;
    leave();
    goBack();
  });
  const { items, stage } = picks;
  const take = useVoiceTake({
    allowed: null,
    deliver: async (_typed, pieces) => {
      kept.current = (await pieces()).map(({ uri, durationMs }) => {
        const file = new File(uri);
        return { file, size: file.size, durationMs };
      });
      picks.choose(kept.current.map(({ file: { uri } }) => uploadPart({ uri, name: recordingName(M4A), type: M4A })));
      picks.start();
      return true;
    },
  });
  // The app has its own copy by now, or never gets one.
  useEffect(
    () => () => {
      for (const { file } of kept.current) if (file.exists) file.delete();
    },
    [],
  );
  const { phase } = take;
  const isThere = phase !== "idle" && phase !== "sending";
  const leave = useUnsavedGuard(isThere || items.length > 0);
  const hasFailed = items.some(({ status }) => status === "failed");
  const isGoing = phase === "sending" || (items.length > 0 && !hasFailed);

  return (
    <SettingsPage
      title={t("workspaceApps.recorder.title", { name: app.name })}
      bottom={
        isGoing ? (
          <Button
            variant="secondary"
            wide
            label={t("common.cancel")}
            disabled={phase === "sending" || stage === "adding"}
            onPress={() => {
              leave();
              picks.cancel();
              goBack();
            }}
          />
        ) : (
          <Button
            variant="primary"
            wide
            label={t(hasFailed ? "common.retry" : "workspaceApps.recorder.add")}
            disabled={!hasFailed && phase !== "locked" && phase !== "paused"}
            onPress={() => (hasFailed ? picks.start() : void take.send())}
          />
        )
      }
    >
      <Text style={styles.who}>{t("workspaceApps.recorder.who", { name: app.name })}</Text>
      <Gap />
      {items.length > 0 ? (
        <GroupedList>
          {items.map((item) => (
            <PickedRow key={item.id} item={item} />
          ))}
        </GroupedList>
      ) : isThere ? (
        <View style={[styles.take, { backgroundColor: c.raised }]}>
          <VoiceTakeBar take={take} tones={[c.ink, c.ink]} surface={c.raised} />
        </View>
      ) : (
        <GroupedList>
          <GroupedRow
            icon="mic"
            label={t("voice.record")}
            disabled={phase === "sending"}
            onPress={() => void take.start(true)}
          />
        </GroupedList>
      )}
      {phase === "paused" && isTakeWhole(take) ? (
        <>
          <Gap />
          <Notice icon="info" style={styles.notice}>
            {t("workspaceApps.recorder.longest")}
          </Notice>
        </>
      ) : null}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  who: { marginHorizontal: 16 },
  // The capsule a take has in the chat.
  take: {
    height: COMPOSER_FIELD,
    borderRadius: COMPOSER_FIELD / 2,
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: INSET,
  },
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
});
