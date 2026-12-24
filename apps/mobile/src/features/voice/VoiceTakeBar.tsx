import { VOICE_MAX_MS, voiceClock } from "@agenteschat/client/lib/voice";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, View, type ViewStyle } from "react-native";
import { GestureDetector, usePanGesture } from "react-native-gesture-handler";
import Animated, { type CSSTransitionProperties, cubicBezier, useSharedValue } from "react-native-reanimated";
import { scheduleOnRN } from "react-native-worklets";
import { CHROME_MAX_SCALE, Icon, PressScale, Text, useTheme } from "@/ui";
import { FIELD_COLUMNS } from "@/ui/Composer";
import { withOpacity } from "../chat/turn";
import { useColors } from "../shared/hooks";
import { secondsLeft, waveAt } from "./logic";
import { FOLD_MS, LIVE_WAVE, type useVoiceTake } from "./useVoiceTake";
import { PixelWave } from "./VoiceBars";

/** The mic and the take's controls: the field's round buttons. */
export const MIC = FIELD_COLUMNS.button;
/** The controls' glyph: Material's 24dp icon on Android (IconButtonSmallTokens). */
export const GLYPH = Platform.OS === "android" ? 24 : 20;
/** Each control's room inside the capsule: centered in its height, which its slop reaches. */
export const INSET = FIELD_COLUMNS.inset;
/** Between a time and a control, and between two controls, which share it as their slop: each keeps `TOUCH` its own. */
const GAP = 8;

/** A thrown-away take's wave folds into where the trash is (its left end), as long as `FOLD_MS`. */
type Fold = Pick<ViewStyle, "opacity" | "transform"> & CSSTransitionProperties<ViewStyle>;
const FOLD_EASE = cubicBezier(0.23, 1, 0.32, 1);
const OPEN: Fold = {
  opacity: 1,
  transform: [{ scaleX: 1 }],
  transitionProperty: ["opacity", "transform"],
  transitionDuration: 0,
};
const FOLDED: Fold = {
  opacity: 0,
  transform: [{ scaleX: 0.04 }],
  transitionProperty: ["opacity", "transform"],
  transitionDuration: FOLD_MS,
  transitionTimingFunction: FOLD_EASE,
};

export type Take = ReturnType<typeof useVoiceTake>;
interface Looks {
  take: Take;
  /** The wave's two colours. */
  tones: readonly [string, string];
  /** What it lies on, where that is one colour: a live wave fades into it. */
  surface: string | null;
}

/** Where a take is as it shows: thrown away, what showed it stays while its wave folds. */
export function takeShown({ phase, foldFrom }: Pick<Take, "phase" | "foldFrom">) {
  const isFolding = phase === "discarding";
  const shown = isFolding ? foldFrom : phase;
  return { isFolding, isHeld: shown === "hold", isLocked: shown === "locked", isPaused: shown === "paused" };
}

/** Its clock while it records: the last seconds count down. */
export function useTakeClock({ seconds }: Pick<Take, "seconds">) {
  const { t } = useTranslation();
  const left = secondsLeft(seconds * 1000);
  return {
    isEnding: left !== null,
    clock: left !== null ? t("voice.left", { seconds: left }) : voiceClock(seconds * 1000),
  };
}

/** The wave and the scrub on it, for the held field and the bar; thrown away, it folds into the trash. */
export function TakeWave({ take, tones, surface }: Looks) {
  const c = useColors();
  const { reducedMotion } = useTheme();
  const { isFolding, isPaused } = takeShown(take);
  const scrubStart = useSharedValue(0);
  const scrubWidth = useSharedValue(0);
  const scrub = usePanGesture({
    enabled: take.phase === "paused",
    activeOffsetX: [-2, 2],
    onBegin: (e) => {
      "worklet";
      if (scrubWidth.value > 0) scrubStart.value = waveAt(e.x, scrubWidth.value);
      take.progress.value = scrubStart.value;
    },
    onUpdate: (e) => {
      "worklet";
      if (scrubWidth.value > 0) take.progress.value = waveAt(e.x, scrubWidth.value);
    },
    onFinalize: () => {
      "worklet";
      scheduleOnRN(take.scrub, take.progress.value);
    },
  });
  return (
    <GestureDetector gesture={scrub}>
      <Animated.View
        style={[styles.wave, isFolding && !reducedMotion ? FOLDED : OPEN]}
        onLayout={(e) => {
          scrubWidth.value = e.nativeEvent.layout.width;
        }}
      >
        <PixelWave
          inner={take.inner}
          edge={take.edge}
          progress={take.progress}
          tones={tones}
          off={withOpacity(c.faint, 0.45)}
          onWidth={take.setWidth}
          height={LIVE_WAVE}
          handle={isPaused}
          {...(isPaused ? {} : { fade: surface })}
        />
      </Animated.View>
    </GestureDetector>
  );
}

/** A take hands free or paused, in one line: its clock, its wave and what can be done with it. */
export function VoiceTakeBar(looks: Looks) {
  const { take } = looks;
  const { t } = useTranslation();
  const c = useColors();
  const { isLocked } = takeShown(take);
  const { clock, isEnding } = useTakeClock(take);
  // One control the mic's size, the glyph alone; its slop fills the capsule's height. The trash is the row's last.
  const control = (icon: "pause" | "play" | "mic" | "trash", label: string, onPress: () => void) => (
    <PressScale
      to={0.9}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      hitSlop={{
        top: INSET,
        bottom: INSET,
        left: icon === "trash" ? GAP / 2 : INSET,
        right: icon === "trash" ? INSET : GAP / 2,
      }}
      style={styles.button}
    >
      <View style={styles.center}>
        <Icon name={icon} size={GLYPH} color={icon === "trash" ? c.danger : icon === "pause" ? c.muted : c.ink2} />
      </View>
    </PressScale>
  );
  const trash = control("trash", t("voice.delete"), () => void take.cancel(true));
  if (isLocked)
    return (
      <>
        <Text
          variant="subhead"
          tone="muted"
          numberOfLines={1}
          style={[styles.time, styles.timeLead, isEnding && { color: c.danger }]}
        >
          {clock}
        </Text>
        <View style={styles.gapWide} />
        <TakeWave {...looks} />
        <View style={styles.gapWide} />
        {control("pause", t("voice.pause"), () => void take.pause())}
        <View style={styles.gap} />
        {trash}
      </>
    );
  // Paused and not listened to yet, the whole length alone; once played or scrubbed, where it is of the whole.
  const started = take.listening || take.seconds !== take.total;
  const pausedTime = started
    ? `${voiceClock(take.seconds * 1000)} / ${voiceClock(take.total * 1000)}`
    : voiceClock(take.total * 1000);
  return (
    <>
      {control(
        take.listening ? "pause" : "play",
        take.listening ? t("voice.stop") : t("voice.listen"),
        () => void take.listen(),
      )}
      <View style={styles.gapWide} />
      <TakeWave {...looks} />
      <View style={styles.gapWide} />
      <Text
        variant="subhead"
        tone="muted"
        numberOfLines={1}
        maxFontSizeMultiplier={CHROME_MAX_SCALE}
        style={styles.time}
      >
        {pausedTime}
      </Text>
      <View style={styles.gap} />
      {isTakeWhole(take) ? null : (
        <>
          {control("mic", t("voice.resume"), () => void take.resume())}
          <View style={styles.gap} />
        </>
      )}
      {trash}
    </>
  );
}

/** As long as a take can be: it doesn't go on. */
export const isTakeWhole = ({ total }: Pick<Take, "total">) => total * 1000 >= VOICE_MAX_MS;

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  button: { width: MIC, height: MIC, borderRadius: MIC / 2 },
  time: { flexShrink: 0, fontVariant: ["tabular-nums"] },
  // The clock starts 14 from the capsule's edge, as the field's words: its inset and the rest.
  timeLead: { marginLeft: 14 - INSET },
  gap: { width: GAP },
  gapWide: { width: 12 },
  wave: {
    flex: 1,
    minWidth: 0,
    height: LIVE_WAVE,
    flexDirection: "row",
    alignItems: "center",
    transformOrigin: "left center",
  },
});
