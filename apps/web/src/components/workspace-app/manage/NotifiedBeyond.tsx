import { useChangeAppAccess, type WorkspaceAppAccess } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { folded } from "@agenteschat/client/lib/workspace-app-manage";
import { Avatar, Button, Card, EmptyState, Section, SettingRow, SettingRows } from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { SeeAll } from "./SeeAll";
import { TakeBack } from "./TakeBack";

/**
 * The people an app isn't open to whom a person let it notify all the same (ADR 0409 §11), each to take back at once:
 * what it has open in their inbox goes away with it.
 */
export function NotifiedBeyond({ access }: { access: WorkspaceAppAccess }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const toast = useToast();
  const { mutate, isPending } = useChangeAppAccess(org.id, access.app.id);
  const [all, setAll] = useState(false);
  const [taking, setTaking] = useState<{ id: string; name: string } | null>(null);
  const people = access.notifies ?? [];
  const { shown, folds } = folded(people, all);
  const takeBack = (person: string) =>
    mutate(
      { notify: [{ person, on: false }] },
      { onSuccess: () => setTaking(null), onError: (error) => toast.show(errorText(t, error), "error") },
    );
  const title = t("workspaceApps.share.notifies");
  return (
    <Section
      title={title}
      info={{ name: t("common.about", { label: title }), text: t("workspaceApps.reach.notifyLine") }}
    >
      {people.length === 0 ? (
        <EmptyState size="inline" title={t("workspaceApps.manage.noNotifies")} />
      ) : (
        <Card>
          <SettingRows>
            {shown.map(({ id, name }) => (
              <SettingRow
                key={id}
                fit
                lead={<Avatar kind="person" size="sm" name={name} imageUrl={dir.memberById.get(id)?.image} />}
                title={name}
              >
                <Button
                  size="sm"
                  aria-label={t("workspaceApps.share.stopNotifying", { who: name })}
                  onClick={() => setTaking({ id, name })}
                >
                  {t("workspaceApps.outside.takeBack")}
                </Button>
              </SettingRow>
            ))}
          </SettingRows>
        </Card>
      )}
      {folds && <SeeAll count={people.length} all={all} onChange={setAll} />}
      {taking && (
        <TakeBack
          title={t("workspaceApps.share.stopNotifyingAsk", { name: access.app.name, who: taking.name })}
          line={t("workspaceApps.share.stopNotifyingLine")}
          action={t("workspaceApps.outside.takeBack")}
          pending={isPending}
          onConfirm={() => takeBack(taking.id)}
          onClose={() => setTaking(null)}
        />
      )}
    </Section>
  );
}
