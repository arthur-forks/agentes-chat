import type { scheduleState } from "@agenteschat/client/lib/workspace-app-schedules";
import { Chip } from "@agenteschat/ui";

/** Beside a schedule's name: "Paused", for it kept failing, or "Off", for somebody switched it off. */
export const ScheduleChip = ({ stands }: { stands: ReturnType<typeof scheduleState> }) =>
  stands && <Chip icon={stands.state === "paused" ? "pause" : undefined}>{stands.text}</Chip>;
