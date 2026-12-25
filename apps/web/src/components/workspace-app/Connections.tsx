import { useWorkspaceAppSockets, type WorkspaceAppSocketsOf } from "@agenteschat/client";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { appConnections, socketRow } from "@agenteschat/client/lib/workspace-app-sockets";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { SeeAll } from "./manage/SeeAll";
import { AppRecord } from "./Record";

/**
 * The connections an app's code opened to outside services (ADR 0408 §10), those of one Listener or Step or all: the open
 * ones, and what became of the others. Nothing until there is one: most apps never open any.
 */
export function Connections({ app, of }: { app: string; of?: WorkspaceAppSocketsOf }) {
  const { t, i18n } = useTranslation();
  const list = useWorkspaceAppSockets(useOrg().org.id, app, of);
  const [all, setAll] = useState(false);
  const { open, closed } = appConnections(list.data?.pages);
  const { shown, folds } = folded(open, all);
  const row = (one: (typeof open)[number]) => socketRow(t, i18n.language, one, { isNamed: !of });
  const older = t("workspaceApps.listeners.older");
  const hint = t("workspaceApps.sockets.hint");
  return (
    <>
      {open.length > 0 && (
        <AppRecord
          title={t("workspaceApps.sockets.open")}
          hint={hint}
          rows={shown.map(row)}
          list={{ ...list, hasNextPage: false }}
          foot={folds && <SeeAll count={open.length} all={all} onChange={setAll} />}
          older={older}
        />
      )}
      {(closed.length > 0 || (list.error && !list.data)) && (
        <AppRecord
          title={t("workspaceApps.sockets.closed")}
          hint={open.length > 0 ? undefined : hint}
          rows={list.data && closed.map(row)}
          list={list}
          older={older}
        />
      )}
    </>
  );
}
