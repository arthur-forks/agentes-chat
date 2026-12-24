import { useWorkspaceAppSockets, type WorkspaceAppSocketsOf } from "@agenteschat/client";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { appConnections, socketRow } from "@agenteschat/client/lib/workspace-app-sockets";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrgId } from "../shared/hooks";
import { SeeAll } from "./AppReach";
import { AppRecord } from "./AppRecord";

/**
 * The connections an app's code opened to outside services (ADR 0408 §10), as on the web: those of one Listener or Step or
 * all, the open ones and what became of the others. Nothing until there is one: most apps never open any.
 */
export function Connections({ app, of }: { app: string; of?: WorkspaceAppSocketsOf }) {
  const { t, i18n } = useTranslation();
  const list = useWorkspaceAppSockets(useOrgId(), app, of);
  const [all, setAll] = useState(false);
  const { open, closed } = appConnections(list.data?.pages);
  const { shown, folds } = folded(open, all);
  const row = (one: (typeof open)[number]) => socketRow(t, i18n.language, one, { isNamed: !of });
  const older = t("workspaceApps.listeners.older");
  const hint = t("workspaceApps.sockets.hint");
  return (
    <>
      {open.length > 0 ? (
        <AppRecord
          title={t("workspaceApps.sockets.open")}
          hint={hint}
          rows={shown.map(row)}
          list={{ ...list, hasNextPage: false }}
          foot={folds && !all ? <SeeAll count={open.length} onPress={() => setAll(true)} /> : null}
          older={older}
        />
      ) : null}
      {closed.length > 0 || (list.error && !list.data) ? (
        <AppRecord
          title={t("workspaceApps.sockets.closed")}
          {...(open.length > 0 ? {} : { hint })}
          rows={list.data && closed.map(row)}
          list={list}
          older={older}
        />
      ) : null}
    </>
  );
}
