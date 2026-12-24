import type { ReactNode, RefObject } from "react";
import { Icon } from "../icons/Icon";
import type { useVoiceRecorder } from "./voice-recorder";

export interface VoiceTakeLabels {
  /** The row's name ("Gravando áudio"). */
  recording: string;
  listen: string;
  stopListening: string;
}

/**
 * A recording while it is made, as a row: the red dot, the time and the wave as it is heard, and once paused, play in the
 * dot's place and a wave to move through. `children` go after the wave: a hint, the button that deletes it.
 */
export function VoiceTakeRow({
  rec,
  wave,
  labels,
  children,
}: {
  rec: Pick<
    ReturnType<typeof useVoiceRecorder>,
    "phase" | "listening" | "toggleListening" | "timer" | "onWavePointerDown"
  >;
  /** The canvas the recorder draws on. */
  wave: RefObject<HTMLCanvasElement | null>;
  labels: VoiceTakeLabels;
  children?: ReactNode;
}) {
  const isPaused = rec.phase === "paused";
  return (
    // biome-ignore lint/a11y/useSemanticElements: a recording's controls, named as one
    <div className="ac-composer__voice" role="group" aria-label={labels.recording} data-paused={isPaused || undefined}>
      {isPaused ? (
        <button
          type="button"
          className="ac-voice__play ac-composer__listen"
          aria-label={rec.listening ? labels.stopListening : labels.listen}
          onClick={() => void rec.toggleListening()}
        >
          <Icon name={rec.listening ? "pause" : "play"} size={14} />
        </button>
      ) : (
        <span className="ac-composer__voice-dot" aria-hidden="true" />
      )}
      <span ref={rec.timer} className="ac-composer__voice-time">
        0:00
      </span>
      <canvas ref={wave} className="ac-composer__wave" onPointerDown={rec.onWavePointerDown} />
      {children}
    </div>
  );
}
