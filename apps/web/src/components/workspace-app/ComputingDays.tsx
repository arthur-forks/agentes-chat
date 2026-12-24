import type { computingRows } from "@agenteschat/client/lib/workspace-app-usage";
import { SettingRow, UsageDays } from "@agenteschat/ui";

/** The computing of the last days added up, over a small column for each. None while nothing ran. */
export function ComputingDays({ computing }: { computing: ReturnType<typeof computingRows> }) {
  const { total, totalTitle, label, bars } = computing;
  return (
    <SettingRow
      title={totalTitle}
      value={total}
      under={
        bars && (
          <UsageDays
            size="sm"
            label={label}
            days={bars.map(({ key, value, title }) => ({ key, title, parts: [{ key: "computing", value }] }))}
          />
        )
      }
    />
  );
}
