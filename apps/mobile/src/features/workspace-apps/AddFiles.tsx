import { type PickedItem, useAppPicks } from "@agenteschat/client/lib/app-picker";
import { errorText } from "@agenteschat/client/lib/errors";
import { fileIcon, formatBytes } from "@agenteschat/client/lib/files";
import { numberFormat } from "@agenteschat/client/lib/format";
import * as Clipboard from "expo-clipboard";
import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Linking, StyleSheet } from "react-native";
import { Button, EmptyState, GroupedList, GroupedRow, Notice, useToast } from "@/ui";
import { iconOf } from "../files/file-row";
import type { LocalFile } from "../files/local-files";
import { chooseFiles, choosePhotos, pastedImage, takePhoto } from "../files/pick";
import { uploadPart } from "../files/upload-part";
import { Gap, SettingsPage, useUnsavedGuard } from "../settings/parts";
import { useOrgId } from "../shared/hooks";
import { goBack } from "../shared/parts";
import { type HeldPick, heldPick, letGo } from "./page-files";

/**
 * The files a person gives an app from its page (ADR 0415 §5), the web's dialog as a screen over it: from the photos, the
 * camera, the phone's files or a copied picture. Nothing is sent, and the page learns nothing, before they press Add.
 */
export function AddFilesScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const [held] = useState(() => heldPick(id));
  if (held) return <Picking id={id} held={held} />;
  // Opened again after the app was closed: the page that asked is gone.
  return (
    <SettingsPage title="">
      <EmptyState size="inline" title={t("errors.said.gone")} />
    </SettingsPage>
  );
}

function Picking({ id, held: { app, ask, done } }: { id: string; held: HeldPick }) {
  const { t, i18n } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const picks = useAppPicks(orgId, app.id, ask, (files) => {
    letGo(id);
    done(files);
    if (!files) return;
    leave();
    goBack();
  });
  const { items, stage, refused } = picks;
  const leave = useUnsavedGuard(items.length > 0);
  const isChoosing = stage === "choosing";
  const isGoing = !isChoosing && (stage === "adding" || items.some(({ status }) => status === "sending"));
  const room = ask.most - items.length;

  const [canPaste, setCanPaste] = useState(false);
  useEffect(() => {
    // Only whether there is one: reading it is what makes iOS ask.
    void Clipboard.hasImageAsync().then(setCanPaste, () => {});
  }, []);
  const [isPicking, setPicking] = useState(false);
  const from = async (pick: () => Promise<LocalFile[] | null>) => {
    setPicking(true);
    try {
      const files = await pick();
      if (files && files.length > 0) picks.choose(files.map(uploadPart));
    } catch {
      toast({ title: t("mobile.files.loadFailed"), icon: "x" });
    } finally {
      setPicking(false);
    }
  };
  const camera = async () => {
    const taken = await takePhoto();
    if (!taken)
      toast({
        title: t("mobile.plus.noCamera"),
        icon: "camera",
        action: { label: t("mobile.common.openSettings"), onPress: () => void Linking.openSettings() },
      });
    return taken;
  };
  const paste = async () => {
    const image = await pastedImage();
    if (!image) toast({ title: t("mobile.plus.pasteGone"), icon: "paste" });
    return image && [image];
  };
  const places = [
    { icon: "image", label: t("mobile.plus.photos"), pick: () => choosePhotos(room) },
    { icon: "camera", label: t("mobile.plus.camera"), pick: camera },
    { icon: "file", label: t("mobile.plus.file"), pick: chooseFiles },
    ...(canPaste ? [{ icon: "paste" as const, label: t("mobile.plus.paste"), pick: paste }] : []),
  ] as const;

  const percent = numberFormat(i18n.language, { style: "percent", maximumFractionDigits: 0 });
  const said = ({ file, status, progress, error }: PickedItem) => {
    if (status === "failed") return errorText(t, error, i18n.language);
    if (isChoosing) return formatBytes(i18n.language, file.size);
    if (status === "chosen") return t("drive.uploadWaiting");
    return status === "sending" ? percent.format(Math.floor(progress * 100) / 100) : t("drive.uploadDone");
  };
  const limits = [
    ...refused.larger.map((name) =>
      t("workspaceApps.files.tooLarge", { name, max: formatBytes(i18n.language, picks.maxBytes) }),
    ),
    ...(refused.more ? [t("workspaceApps.files.atMost", { count: ask.most })] : []),
  ];
  return (
    <SettingsPage
      title={t("workspaceApps.files.title", { name: app.name })}
      bottom={
        isGoing ? (
          <Button
            variant="secondary"
            wide
            label={t("common.cancel")}
            disabled={stage === "adding"}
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
            label={t(isChoosing ? "issues.files.add" : "common.retry")}
            disabled={items.length === 0}
            onPress={picks.start}
          />
        )
      }
    >
      {items.length > 0 ? (
        <>
          <Gap />
          <GroupedList>
            {items.map((item) => (
              <GroupedRow
                key={item.id}
                icon={iconOf(fileIcon(item.file.name, item.file.type))}
                label={item.file.name}
                labelLines={0}
                sub={said(item)}
                subLines={0}
                {...(item.status === "chosen" || item.status === "failed"
                  ? {
                      remove: {
                        label: t("common.removeName", { name: item.file.name }),
                        onPress: () => picks.remove(item.id),
                      },
                    }
                  : {})}
              />
            ))}
          </GroupedList>
        </>
      ) : null}
      {limits.length > 0 ? (
        <>
          <Gap />
          <Notice icon="info" style={styles.notice}>
            {limits.join("\n")}
          </Notice>
        </>
      ) : null}
      {isChoosing && room > 0 ? (
        <>
          <Gap />
          <GroupedList>
            {places.map(({ icon, label, pick }) => (
              <GroupedRow key={icon} icon={icon} label={label} disabled={isPicking} onPress={() => void from(pick)} />
            ))}
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  // The page has the sides already.
  notice: { marginHorizontal: 0 },
});
