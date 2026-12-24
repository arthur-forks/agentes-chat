import { type VersionPart, versionState } from "@agenteschat/client/lib/workspace-app-versions";
import type { WorkspaceAppVersionLine } from "@agenteschat/client";
import { Chip, type ChipTone, codeAndBold, Icon, type IconName } from "@agenteschat/ui";
import { useTranslation } from "react-i18next";
import { softBreaks } from "@/lib/soft-breaks";
import "./versions.css";

const LOOK: Record<Exclude<WorkspaceAppVersionLine["state"], "past">, { icon: IconName; tone: ChipTone }> = {
  live: { icon: "check", tone: "done" },
  ready: { icon: "bolt", tone: "neutral" },
  held: { icon: "clock", tone: "neutral" },
  waits: { icon: "waiting", tone: "waiting" },
};

export function VersionChip({ state }: { state: WorkspaceAppVersionLine["state"] }) {
  const { t } = useTranslation();
  return state === "past" ? null : <Chip {...LOOK[state]}>{versionState(t, state)}</Chip>;
}

/** What a Version changes, in words: each part a heading with its points. The same in the dialog it goes live by. */
export const VersionParts = ({ parts }: { parts: VersionPart[] }) =>
  parts.map(({ key, title, points, alert }) => (
    <section key={key} className="app-ver__part">
      <h3 className="ac-iconline">
        {alert && <Icon name="alert" size={16} tone="warn" />}
        <span>{title}</span>
      </h3>
      <ul>
        {points.map((point) => (
          <li key={point.key}>
            {codeAndBold(point.text).map((part) => (typeof part === "string" ? softBreaks(part, "._/") : part))}
            {point.notes?.map((note) => (
              <span key={note} className="app-ver__note">
                {note}
              </span>
            ))}
          </li>
        ))}
      </ul>
    </section>
  ));
