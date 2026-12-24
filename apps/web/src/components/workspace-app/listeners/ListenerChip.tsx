import type { WorkspaceAppListenerState } from "@agenteschat/client";
import { listenerStateText } from "@agenteschat/client/lib/workspace-app-listeners";
import { Chip, type ChipProps } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";

const STATES: Record<WorkspaceAppListenerState, Pick<ChipProps, "tone" | "icon">> = {
  starting: {},
  running: { tone: "done", icon: "check" },
  waiting: { icon: "clock" },
  stopped: { icon: "close" },
  halted: { tone: "waiting", icon: "stop" },
  paused: { icon: "pause" },
};
/** How a Listener stands (ADR 0407 §10), beside its name. */
export function ListenerChip({ state }: { state: WorkspaceAppListenerState }) {
  const { t } = useTranslation();
  return <Chip {...STATES[state]}>{listenerStateText(t, state)}</Chip>;
}
