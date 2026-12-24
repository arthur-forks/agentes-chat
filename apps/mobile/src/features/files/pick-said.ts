import type { TFunction } from "i18next";
import { Linking } from "react-native";
import type { useToast } from "@/ui";
import type { LocalFile } from "./local-files";
import { pastedImage, takePhoto } from "./pick";

/** A photo, or nothing with why said: the person doesn't let the app use the camera. */
export async function photoOrSaid(t: TFunction, toast: ReturnType<typeof useToast>): Promise<LocalFile[]> {
  const taken = await takePhoto();
  if (!taken)
    toast({
      title: t("mobile.plus.noCamera"),
      icon: "camera",
      action: { label: t("mobile.common.openSettings"), onPress: () => void Linking.openSettings() },
    });
  return taken ?? [];
}

/** The copied picture, or nothing with why said: it was replaced since the row was drawn. */
export async function pastedOrSaid(t: TFunction, toast: ReturnType<typeof useToast>): Promise<LocalFile[]> {
  const image = await pastedImage();
  if (!image) toast({ title: t("mobile.plus.pasteGone"), icon: "paste" });
  return image ? [image] : [];
}
