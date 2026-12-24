import { useApi, type WorkspaceAppAddedFile, type WorkspaceAppFileAbout } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import type { AppBridgeHost, AppPick, AppRecorded } from "@agenteschat/client/lib/workspace-app-bridge";
import { useRef } from "react";
import { useTranslation } from "react-i18next";
import { useToast } from "@/ui";
import { router } from "@/ui/navigation";
import { appFileCopy, downloadFile } from "../files/source";
import type { AppHref } from "../links/logic";
import { useOrgId } from "../shared/hooks";
import { successHaptic } from "../shared/parts";

interface App {
  id: string;
  name: string;
}
/** A file the page showed, by what stands for it there. */
export interface HeldFile extends WorkspaceAppFileAbout {
  app: App;
  ref: string;
}
/** What the page asked a person to add, and who hears of it. */
export interface HeldPick {
  app: App;
  ask: AppPick;
  done: (files: WorkspaceAppAddedFile[] | null) => void;
}
/** What the page asked a person to record: `folder` stands for where it goes. */
export interface HeldRecord {
  app: App;
  folder: string;
  done: (files: AppRecorded[] | null) => void;
}
type Held = HeldFile | HeldPick | HeldRecord;

/**
 * What the screens over an app's page are about, by a number of this run's. What stands for a file or a folder opens it,
 * so it goes in no address: addresses are kept, and said to others.
 */
const held = new Map<string, Held>();
let last = 0;
const hold = (what: Held) => {
  const id = String(++last);
  held.set(id, what);
  return id;
};
export const heldFile = (id: string) => {
  const what = held.get(id);
  return what && "ref" in what ? what : null;
};
export const heldPick = (id: string) => {
  const what = held.get(id);
  return what && "ask" in what ? what : null;
};
export const heldRecord = (id: string) => {
  const what = held.get(id);
  return what && "folder" in what ? what : null;
};
export const letGo = (id: string) => void held.delete(id);

/** Saves a file the page showed, wherever the system asks to put it. */
export function useSaveAppFile() {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const toast = useToast();
  const busy = useRef(false);
  return async (app: string, ref: string, about?: WorkspaceAppFileAbout) => {
    if (busy.current) return;
    busy.current = true;
    try {
      const file = about ?? (await api.workspaceApps.aboutFile(orgId, app, ref));
      toast({ title: t("mobile.settings.import.preparing"), icon: "down" });
      if (await downloadFile(await appFileCopy(api.workspaceApps.fileUrl(orgId, app, ref), file))) {
        successHaptic();
        toast({ title: t("common.saved") });
      }
    } catch (error) {
      toast({ title: errorText(t, error, i18n.language), icon: "x" });
    } finally {
      busy.current = false;
    }
  };
}

/**
 * What the product does with an app's files as its page asks (ADR 0415 §5), each on a screen of the product's over the
 * page. `asked`: the person pressed in the page just now.
 */
export function usePageFiles(app: App, asked: () => boolean): Pick<AppBridgeHost, "file" | "pick" | "record"> {
  const { t, i18n } = useTranslation();
  const api = useApi();
  const orgId = useOrgId();
  const toast = useToast();
  const save = useSaveAppFile();
  const opening = useRef(false);
  const open = async (ref: string) => {
    if (opening.current) return;
    opening.current = true;
    try {
      const about = await api.workspaceApps.aboutFile(orgId, app.id, ref);
      router.push(`/app-file/${hold({ ...about, app, ref })}` as AppHref);
    } catch (error) {
      toast({ title: errorText(t, error, i18n.language), icon: "x" });
    } finally {
      opening.current = false;
    }
  };
  return {
    file: (ref, to) => {
      if (asked()) void (to === "open" ? open(ref) : save(app.id, ref));
    },
    pick: (ask) =>
      new Promise((done) => {
        // Nothing is dropped on a phone's page, and what is pasted there comes with a press.
        if (!asked()) return done(null);
        router.push(`/app-files/${hold({ app, ask, done })}` as AppHref);
      }),
    record: (folder) =>
      new Promise((done) => {
        if (!asked()) return done(null);
        router.push(`/app-record/${hold({ app, folder, done })}` as AppHref);
      }),
  };
}
