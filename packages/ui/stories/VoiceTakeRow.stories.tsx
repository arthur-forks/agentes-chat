import type { Meta, StoryObj } from "@storybook/react-vite";
import { type ReactNode, useEffect, useRef } from "react";
import { fn } from "storybook/test";
import { Button } from "../src/components/Button";
import { VoiceTakeRow } from "../src/components/VoiceTakeRow";
import type { VoicePhase } from "../src/components/voice-recorder";
import { drawVoiceWave } from "../src/components/voice-wave";

const levels = Array.from({ length: 90 }, (_, i) => 0.15 + 0.8 * Math.abs(Math.sin(i * 0.7) * Math.cos(i * 0.23)));
const labels = {
  recording: "Recording audio",
  listen: "Listen to your recording",
  stopListening: "Stop listening",
};

/** The row with a take in it, its wave and clock drawn as the recorder draws them. */
function Take({
  phase,
  listening = false,
  time,
  width = 420,
  children,
}: {
  phase: VoicePhase;
  listening?: boolean;
  time: string;
  width?: number;
  children?: ReactNode;
}) {
  const wave = useRef<HTMLCanvasElement>(null);
  const timer = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (timer.current) timer.current.textContent = time;
    drawVoiceWave(wave.current, levels, phase === "rec" ? { live: true } : { progress: 0.35, handle: true });
  }, [phase, time]);
  return (
    <div style={{ width, maxWidth: "100%" }}>
      <VoiceTakeRow
        rec={{ phase, listening, timer, toggleListening: async () => {}, onWavePointerDown: fn() }}
        wave={wave}
        labels={labels}
      >
        {children}
      </VoiceTakeRow>
    </div>
  );
}

const meta = {
  title: "Kit/Media/VoiceTakeRow",
  component: VoiceTakeRow,
  parameters: { layout: "padded" },
} satisfies Meta;
export default meta;
type Story = StoryObj;

export const Recording: Story = { render: () => <Take phase="rec" time="0:07" /> };
export const Paused: Story = { render: () => <Take phase="paused" time="0:42" /> };
export const Listening: Story = {
  name: "Listening back",
  render: () => <Take phase="paused" listening time="0:15" />,
};
/** The last seconds count down, however narrow it is. */
export const SecondsLeft: Story = {
  name: "Seconds left, narrow",
  render: () => (
    <Take phase="rec" time="4:51" width={280}>
      <span className="ac-composer__voice-hint" data-left>
        9 s left
      </span>
    </Take>
  ),
};
export const WithAButton: Story = {
  name: "With a button after it",
  render: () => (
    <Take phase="paused" time="0:42">
      <Button size="sm" icon="trash">
        Delete recording
      </Button>
    </Take>
  ),
};
