import type { outsideRows } from "@agenteschat/client/lib/workspace-app-activity";
import { Card, Icon, SettingRow, SettingRows } from "@agenteschat/ui";
import { named } from "./ActivityParts";

/** The calls an app's code made to outside services: where, how, and what was answered. */
export function OutsideCalls({ calls }: { calls: ReturnType<typeof outsideRows> }) {
  return (
    <Card>
      <SettingRows>
        {calls.map(({ key, host, line, failed }) => (
          <SettingRow
            key={key}
            title={named(host)}
            sub={line}
            lead={failed ? <Icon name="alert" size={16} tone="danger" /> : undefined}
          />
        ))}
      </SettingRows>
    </Card>
  );
}
