import { APP_REACH_WHY_CHARS } from "@agenteschat/adapters/app-guards";
import {
  useChangeAppAccess,
  useRoles,
  useWorkspaceAppAccess,
  type WorkspaceAppAccess,
  type WorkspaceAppLevel,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { isEveryone, sortRoles } from "@agenteschat/client/lib/roles";
import { accessChange, accessOf, sentTo } from "@agenteschat/client/lib/workspace-app-reach";
import {
  AccessDialog,
  type AccessSubject,
  Avatar,
  Dialog,
  DialogBody,
  Field,
  Icon,
  RoleMark,
  SettingRow,
  Switch,
  Textarea,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { useToast } from "@/lib/toast";
import { ReachRequest } from "./ReachRequest";

/**
 * Who may use a Workspace app (ADR 0401 §3): what is taken away ends as it is saved, and what is added is asked in the
 * app's request, which whoever approves decides right here and anyone else sends. `app`: its id.
 */
export function ShareApp({ app, name, onClose }: { app: string; name: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useWorkspaceAppAccess(org.id, app);
  const [request, setRequest] = useState<string | null>(null);
  const title = t("workspaceApps.share.title", { name });
  if (data && !request) return <Access access={data} title={title} onAsked={setRequest} onClose={onClose} />;
  return (
    <Dialog open onOpenChange={(on) => !on && onClose()} title={title} closeLabel={t("common.close")}>
      <DialogBody>
        {request ? (
          <ReachRequest id={request} wide gone={t("errors.said.gone")} />
        ) : error ? (
          <ErrorState error={error} onRetry={() => void refetch()} />
        ) : (
          <LoadingList count={3} />
        )}
      </DialogBody>
    </Dialog>
  );
}

type Level = WorkspaceAppLevel | "none";

function Access({
  access,
  title,
  onAsked,
  onClose,
}: {
  access: WorkspaceAppAccess;
  title: string;
  onAsked: (request: string) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  const roles = useRoles(org.id);
  const toast = useToast();
  const change = useChangeAppAccess(org.id, access.app.id);
  // As it was when it opened: what someone else changes meanwhile isn't undone by saving this.
  const [before] = useState(() => accessOf(access));
  const [levels, setLevels] = useState(before.levels);
  // A Draft's tools go with its first sharing, unless the person says otherwise.
  const [tools, setTools] = useState<boolean | null>(null);
  const [why, setWhy] = useState("");
  const missing = access.tools.count - access.tools.offered;
  const offers = tools ?? (before.tools || access.app.draft);

  const set = (key: string, level: Level | null) => {
    const next = new Map(levels);
    if (level === null || level === "none") next.delete(key);
    else next.set(key, level);
    setLevels(next);
  };
  const both = (["edit", "use"] as const).map((value) => ({ value, label: t(`workspaceApps.share.level.${value}`) }));
  const waits = (key: string) => before.waiting.has(key) && levels.get(key) === before.levels.get(key);
  const subject = (one: AccessSubject): AccessSubject =>
    waits(one.id) ? { ...one, detail: t("workspaceApps.share.waiting") } : one;
  const subjects: AccessSubject[] = [
    ...sortRoles((roles.data?.roles ?? []).filter((role) => !isEveryone(role))).map((role) =>
      subject({
        id: `r:${role.id}`,
        name: role.name,
        detail: t("vault.access.roleDetail"),
        group: t("vault.access.roles"),
        lead: <RoleMark color={role.color} icon={role.icon} size={24} />,
      }),
    ),
    ...dir.members
      .filter(({ userId }) => userId !== access.owner?.id)
      .map((member) =>
        subject({
          id: `u:${member.userId}`,
          name: member.name,
          detail: member.email,
          group: t("vault.access.peopleGroup"),
          lead: <Avatar kind="person" size="sm" name={member.name} imageUrl={member.image} />,
        }),
      ),
  ];

  const save = () => {
    const people = accessChange(before, { levels, tools: before.tools });
    const asks = missing > 0 && (people !== null || tools !== null) ? offers : before.tools;
    const sent = accessChange(before, { levels, tools: asks, why });
    if (!sent) return onClose();
    change.mutate(sent, {
      onError: (error) => toast.show(errorText(t, error), "error"),
      onSuccess: ({ request, decides }) => {
        if (request && decides) return onAsked(request.id);
        toast.show(request ? sentTo(t, request.decider) : t("vault.access.saved"));
        onClose();
      },
    });
  };

  return (
    <AccessDialog<Level>
      title={title}
      description={t(access.decides ? "workspaceApps.share.hint" : "workspaceApps.share.hintAsk")}
      base={[
        {
          id: "everyone",
          name: t("vault.access.everyone"),
          detail: t(waits("everyone") ? "workspaceApps.share.waiting" : "workspaceApps.share.everyoneText"),
          lead: <Icon name="audienceEveryone" size={20} />,
          level: levels.get("everyone") ?? "none",
          levels: [...both, { value: "none", label: t("vault.access.level.none") }],
          onChange: (level) => set("everyone", level),
        },
      ]}
      subjects={subjects}
      levelOf={({ id }) => levels.get(id)}
      levelsFor={() => both}
      onLevelChange={({ id }, level) => set(id, level)}
      labels={{
        add: t("vault.access.add"),
        addList: t("vault.access.add"),
        addSearch: t("vault.access.addSearch"),
        noResults: t("vault.access.noMatch"),
        removeOf: (name) => t("common.removeName", { name }),
        levelOf: (name) => t("vault.access.levelOf", { name }),
        close: t("common.close"),
        cancel: t("common.cancel"),
        save: t("common.save"),
      }}
      afterList={
        <>
          {missing > 0 && (
            <SettingRow
              title={t("workspaceApps.share.tools", { count: missing })}
              hint={{
                name: t("common.about", { label: t("workspaceApps.tools.title") }),
                text: t("workspaceApps.tools.hint"),
              }}
            >
              <Switch
                aria-label={t("workspaceApps.share.tools", { count: missing })}
                checked={offers}
                onCheckedChange={setTools}
              />
            </SettingRow>
          )}
          {!access.decides && (
            <Field label={t("workspaceApps.share.why")}>
              <Textarea rows={2} value={why} maxLength={APP_REACH_WHY_CHARS} onChange={(e) => setWhy(e.target.value)} />
            </Field>
          )}
        </>
      }
      saving={change.isPending}
      onSave={save}
      onClose={onClose}
    />
  );
}
