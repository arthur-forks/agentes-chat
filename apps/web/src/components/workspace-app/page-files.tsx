import type { WorkspaceAppAddedFile } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import type { AppBridgeHost, AppPick, AppRecorded } from "@agenteschat/client/lib/workspace-app-bridge";
import { dragsFiles } from "@agenteschat/ui";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { useOrg } from "@/components/org-context";
import { useToast } from "@/lib/toast";
import { AddFiles } from "./AddFiles";
import type { AppFile } from "./AppFileView";
import { AppFileView } from "./dialogs";
import { RecordSound } from "./RecordSound";

type Picking = { ask: AppPick; done: (files: WorkspaceAppAddedFile[] | null) => void };
type Recording = { to: string; done: (files: AppRecorded[] | null) => void };

/**
 * What the product does with an app's files as its page asks (ADR 0415 §5): opens one, downloads one, and takes the ones
 * a person adds or records, each in a dialog of the product's that the page can't see into.
 */
export function usePageFiles(app: { id: string; name: string }, pressedInside: () => boolean) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const toast = useToast();
  const [viewing, setViewing] = useState<AppFile | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null);
  /** A page that makes files up and drops them itself gets one dialog, and no other once the person sent it away. */
  const unasked = useRef(false);
  const allow = useCallback(() => {
    unasked.current = false;
  }, []);
  useEffect(() => {
    // The frame alone hears of what is let go over it, and the browser counts no press for it.
    const onDrag = (event: DragEvent) => dragsFiles(event.dataTransfer) && allow();
    window.addEventListener("dragenter", onDrag);
    return () => window.removeEventListener("dragenter", onDrag);
  }, [allow]);

  const last = useRef(0);
  const file: AppBridgeHost["file"] = async (ref, to) => {
    if (!pressedInside()) return;
    allow();
    const mine = ++last.current;
    try {
      const about = await api.workspaceApps.aboutFile(org.id, app.id, ref);
      if (mine !== last.current) return;
      if (to === "open") setViewing({ ...about, ref });
      else fileSaver.save(api.workspaceApps.fileUrl(org.id, app.id, ref), about.name);
    } catch (error) {
      if (mine === last.current) toast.show(errorText(t, error, i18n.language), "error");
    }
  };
  const pick: AppBridgeHost["pick"] = (ask) =>
    new Promise((done) => {
      if (pressedInside()) allow();
      else if (ask.files.length === 0 || unasked.current) return done(null);
      else unasked.current = true;
      setPicking({ ask, done });
    });

  const record: AppBridgeHost["record"] = (to) =>
    new Promise((done) => {
      if (pressedInside()) setRecording({ to, done });
      else done(null);
    });

  const dialogs = (
    <>
      {viewing && (
        <Suspense>
          <AppFileView
            app={app.id}
            file={viewing}
            onClose={() => setViewing(null)}
            onDownload={() => fileSaver.save(api.workspaceApps.fileUrl(org.id, app.id, viewing.ref), viewing.name)}
          />
        </Suspense>
      )}
      {picking && (
        <AddFiles
          app={app}
          ask={picking.ask}
          onAdd={allow}
          onDone={(files) => {
            setPicking(null);
            picking.done(files);
          }}
        />
      )}
      {recording && (
        <RecordSound
          app={app}
          to={recording.to}
          onDone={(files) => {
            setRecording(null);
            recording.done(files);
          }}
        />
      )}
    </>
  );
  return { file, pick, record, dialogs };
}
