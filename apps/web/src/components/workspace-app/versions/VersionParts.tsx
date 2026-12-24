import type { WorkspaceAppVersionLine } from "@agenteschat/client";
import { type VersionPart, type VersionPoint, versionState } from "@agenteschat/client/lib/workspace-app-versions";
import { Button, Checkbox, Chip, type ChipTone, codeAndBold, Icon, type IconName } from "@agenteschat/ui";
import { useId } from "react";
import { useTranslation } from "react-i18next";
import { ReachRequest } from "@/components/workspace-app/ReachRequest";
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

/**
 * What a Version changes, in words: each part a heading with its points. The same in the dialog it goes live by. What it
 * waits for is the app's request itself where one asks for that, so that it is decided or sent right here. `onChoose`: what
 * the person chooses of a part.
 */
export const VersionParts = ({ parts, request, onChoose }: Choosing & { request?: string | null }) => (
  <>
    {request && <ReachRequest id={request} wide />}
    <Parts parts={request ? parts.filter(({ key }) => key !== "waits") : parts} onChoose={onChoose} />
  </>
);

interface Choosing {
  parts: VersionPart[];
  onChoose?: (names: string[], on: boolean) => void;
}

const Parts = ({ parts, onChoose }: Choosing) =>
  parts.map(({ key, title, points, alert, all }) => (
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
            {point.choice && <Choice {...point.choice} onChoose={onChoose} />}
          </li>
        ))}
      </ul>
      {all && (
        <Button size="sm" className="app-ver__more" onClick={() => onChoose?.(all.names, true)}>
          {all.label}
        </Button>
      )}
    </section>
  ));

function Choice({ name, on, label, onChoose }: NonNullable<VersionPoint["choice"]> & Pick<Choosing, "onChoose">) {
  const id = useId();
  return (
    <label htmlFor={id} className="app-ver__choice">
      <Checkbox id={id} checked={on} onCheckedChange={(now) => onChoose?.([name], now)} />
      <span>{label}</span>
    </label>
  );
}
