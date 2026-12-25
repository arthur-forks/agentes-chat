import { type visitRows, visitsShown } from "@agenteschat/client/lib/workspace-app-browsers";
import { useState } from "react";
import { GroupedList, GroupedRow } from "@/ui";
import { SeeAll } from "./AppReach";

/** What an app did in a browser: the last of a long run, and the rest on a press. */
export function BrowserCommands({ commands }: { commands: ReturnType<typeof visitRows> }) {
  const [all, setAll] = useState(false);
  const { shown, folds } = visitsShown(commands, all);
  return (
    <>
      <GroupedList>
        {shown.map(({ key, title, took, failed }) => (
          <GroupedRow
            key={key}
            label={title}
            labelLines={0}
            value={took}
            wholeValue
            {...(failed ? { sub: failed, subLines: 0, subTone: "amber" as const } : {})}
          />
        ))}
      </GroupedList>
      {folds && !all ? <SeeAll count={commands.length} onPress={() => setAll(true)} /> : null}
    </>
  );
}
