import { type visitRows, visitsShown } from "@agenteschat/client/lib/workspace-app-browsers";
import { Card, Icon, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { SeeAll } from "../manage/SeeAll";
import { named } from "./ActivityParts";

/** What an app did in a browser: the last of a long run, and the rest on a press. */
export function BrowserCommands({ commands, label }: { commands: ReturnType<typeof visitRows>; label: string }) {
  const [all, setAll] = useState(false);
  const { shown, folds } = visitsShown(commands, all);
  return (
    <Card aria-label={label} role="group">
      <SettingRows>
        {shown.map(({ key, title, took, failed }) => (
          <SettingRow
            key={key}
            title={named(title)}
            value={took}
            sub={failed ?? undefined}
            lead={failed ? <Icon name="alert" size={16} tone="danger" /> : undefined}
          />
        ))}
      </SettingRows>
      {folds && <SeeAll count={commands.length} all={all} onChange={setAll} />}
    </Card>
  );
}
