import { useChangeAppAccess, useRoles, type WorkspaceAppAccess } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { type AudienceRow, audienceRows, folded } from "@agenteschat/client/lib/workspace-app-manage";
import { accessText } from "@agenteschat/client/lib/workspace-app-reach";
import { Avatar, Button, Card, Icon, RoleMark, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { useReachNames } from "../ReachRequest";
import { ShareApp } from "../ShareApp";
import { SeeAll } from "./SeeAll";
import { TakeBack } from "./TakeBack";

/** Whom an app is open to beside its owner, each to take away at once, and the dialog that adds more. */
export function WhoCanUse({ access, archived }: { access: WorkspaceAppAccess; archived: boolean }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const names = useReachNames();
  const [all, setAll] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [removing, setRemoving] = useState<AudienceRow | null>(null);
  const { mutate, isPending } = useChangeAppAccess(org.id, access.app.id);
  const rows = audienceRows(t, access, names);
  const { shown, folds } = folded(rows, all);
  const remove = ({ who }: AudienceRow) =>
    mutate(
      { changes: [{ who, level: null }] },
      { onSuccess: () => setRemoving(null), onError: (error) => toast.show(errorText(t, error), "error") },
    );
  return (
    <Section
      title={t("workspaceApps.share.who")}
      action={
        !archived && (
          <Button size="sm" onClick={() => setSharing(true)}>
            {t("workspaceApps.share.open")}
          </Button>
        )
      }
    >
      <Card>
        <SettingRows>
          {shown.map((row) => (
            <SettingRow
              key={row.key}
              fit
              lead={<Lead who={row.who} name={row.name} />}
              title={row.name}
              status={t(`workspaceApps.share.level.${row.level}`)}
            >
              <Button
                size="sm"
                aria-label={t("workspaceApps.outside.takeBackName", { host: row.name })}
                onClick={() => setRemoving(row)}
              >
                {t("workspaceApps.outside.takeBack")}
              </Button>
            </SettingRow>
          ))}
          {rows.length === 0 && <SettingRow title={accessText(t, access, names)} />}
        </SettingRows>
      </Card>
      {folds && <SeeAll count={rows.length} all={all} onChange={setAll} />}
      {removing && (
        <TakeBack
          title={t("workspaceApps.manage.removing", { app: access.app.name })}
          line={t("workspaceApps.manage.removingLine", { who: removing.name })}
          action={t("workspaceApps.outside.takeBack")}
          pending={isPending}
          onConfirm={() => remove(removing)}
          onClose={() => setRemoving(null)}
        />
      )}
      {sharing && <ShareApp app={access.app.id} name={access.app.name} onClose={() => setSharing(false)} />}
    </Section>
  );
}

/** As wide as a face, so that every name starts at the same place. */
const Mark = ({ icon }: { icon: "audienceEveryone" | "audiencePeople" }) => (
  <span className="app-tools__mark">
    <Icon name={icon} size={20} />
  </span>
);

function Lead({ who, name }: { who: AudienceRow["who"]; name: string }) {
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const roles = useRoles(org.id).data?.roles;
  if (who.type === "everyone") return <Mark icon="audienceEveryone" />;
  if (who.type === "person")
    return <Avatar kind="person" size="sm" name={name} imageUrl={dir.memberById.get(who.id)?.image} />;
  const role = roles?.find(({ id }) => id === who.id);
  return role ? <RoleMark color={role.color} icon={role.icon} size={24} /> : <Mark icon="audiencePeople" />;
}
