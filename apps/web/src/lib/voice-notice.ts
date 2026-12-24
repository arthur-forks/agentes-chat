import type { VoiceNotice } from "@agenteschat/ui";
import type { TFunction } from "i18next";
import { desktopPlatform, thisMac } from "./desktop";

/** Why a recording didn't start or go, in words, and the way out where the Mac app has one. */
export function voiceNoticeOf(
  t: TFunction,
  notice: VoiceNotice,
): { text: string; way?: { label: string; run(): void } } {
  if (notice !== "blocked") return { text: t(`voice.${notice}`) };
  if (desktopPlatform() !== "mac") return { text: t("voice.blockedWeb") };
  // The way out opens right there: System Settings on the microphone's list.
  return {
    text: t("voice.blockedMac"),
    way: { label: t("voice.openMacSettings"), run: () => void thisMac.openMicrophoneSettings().catch(() => {}) },
  };
}
