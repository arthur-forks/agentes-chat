import { useWorkspaceAppVersions } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  AppMark,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FormStack,
  GroupHeading,
  Locked,
  Select,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useApi } from "@/api/context";
import { ErrorState } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useZipDownload } from "@/hooks/useZipDownload";
import "../versions/versions.css";
import "./packages.css";

/**
 * A Version of an app taken out as an App package (ADR 0403 §11): which one, what the file holds and what stays here.
 * `version`: the one it starts on.
 */
export function ExportPackage({
  app,
  version,
  onClose,
}: {
  app: { id: string; handle: string; name: string };
  version: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const zip = useZipDownload();
  const list = useWorkspaceAppVersions(org.id, app.handle);
  const [picked, setPicked] = useState(version);
  const live = list.data?.pages[0]?.live ?? null;
  const listed = list.data?.pages.flatMap(({ versions }) => versions.map(({ number }) => number)) ?? [];
  const numbers = [...new Set([...listed, version, ...(live === null ? [] : [live])])].sort((a, b) => b - a);
  const download = async () => {
    if (await zip.save(() => api.workspaceApps.exportPackage(org.id, app.id, picked))) onClose();
  };
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      leading={<AppMark color={workspaceAppColor(app.id)} name={app.name} />}
      title={t("workspaceApps.package.exportTitle", { name: app.name })}
      description={t("workspaceApps.package.exportLead")}
      closeLabel={t("common.close")}
    >
      <DialogBody>
        <Locked when={zip.busy}>
          <FormStack>
            <Field label={t("workspaceApps.package.version")}>
              <Select
                value={String(picked)}
                onValueChange={(one) => setPicked(Number(one))}
                options={numbers.map((one) => ({
                  value: String(one),
                  label: t(`workspaceApps.${one === live ? "package.liveOne" : "versions.one"}`, { version: one }),
                }))}
              />
            </Field>
            {list.isError && <ErrorState error={list.error} onRetry={() => void list.refetch()} />}
            {list.hasNextPage && (
              <Button
                size="sm"
                className="app-pack__older"
                loading={list.isFetchingNextPage}
                onClick={() => void list.fetchNextPage()}
              >
                {t("workspaceApps.versions.older")}
              </Button>
            )}
            <div className="app-pack__sides">
              <Side title={t("workspaceApps.package.holds")} of={["holdsSource", "holdsName"]} />
              <Side title={t("workspaceApps.package.leaves")} of={["leavesData", "leavesAccounts", "leavesReach"]} />
            </div>
            <p className="app-ver__quiet">{t("workspaceApps.package.exportUnsigned")}</p>
          </FormStack>
        </Locked>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button variant="primary" icon="download" loading={zip.busy} onClick={() => void download()}>
          {t("workspaceApps.package.download")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

type Said = "holdsSource" | "holdsName" | "leavesData" | "leavesAccounts" | "leavesReach";
function Side({ title, of }: { title: string; of: readonly Said[] }) {
  const { t } = useTranslation();
  return (
    <section>
      <GroupHeading level={3} title={title} />
      <ul className="app-pack__points">
        {of.map((one) => (
          <li key={one}>{t(`workspaceApps.package.${one}`)}</li>
        ))}
      </ul>
    </section>
  );
}
