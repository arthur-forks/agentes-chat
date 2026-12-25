import {
  type WorkspaceAppHandOffPage as Handed,
  type HandOffAct,
  pasteEvents,
  useApi,
  useAppHandOff,
  useHandOffActs,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import {
  type BrowserSight,
  handOffWords,
  useBrowserPresses,
  useBrowserSight,
} from "@agenteschat/client/lib/workspace-app-hand-offs";
import { Button, EmptyState, Locked, PageHeader, shortcut } from "@agenteschat/ui";
import { useEffect } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useExpired } from "@/components/RequestCard";
import { inlineWords } from "@/lib/markdown";
import { usePageTitle } from "@/lib/page-title";
import { useToast } from "@/lib/toast";
import { BrowserStage } from "./BrowserStage";
import "./hand-offs.css";

/**
 * A page of an app's browser that waits for a person (ADR 0411 §10), for whoever it asks: what is to be done there, on
 * which computer and until when, the way to take control, and then the page itself until they say how it went.
 */
export function HandOffPage({ id }: { id: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { data, error, refetch } = useAppHandOff(org.id, id);
  usePageTitle([data ? t("workspaceApps.handOff.title", { name: data.app.name }) : t("browser.title")]);
  if (data)
    return (
      <div className="page page--list">
        <HandOff handOff={data} />
      </div>
    );
  if (!error) return <LoadingPage />;
  return (
    <div className="page page--list">
      <PageHeader title={t("browser.title")} />
      {isGone(error) ? (
        <EmptyState size="page" title={t("errors.said.gone")} />
      ) : (
        <ErrorState error={error} onRetry={() => void refetch()} />
      )}
    </div>
  );
}

function HandOff({ handOff }: { handOff: Handed }) {
  const { t, i18n } = useTranslation();
  const { org, me } = useOrg();
  const toast = useToast();
  const { mutate, isPending, variables } = useHandOffActs(org.id, handOff.id);
  const late = useExpired(handOff.state === "waiting" ? handOff.dueAt : null);
  const { title, where, now, waits } = handOffWords(t, i18n.language, handOff, { meId: me.user.id, late });
  const act = (what: HandOffAct) => mutate(what, { onError: (error) => toast.show(errorText(t, error), "error") });
  const button = (what: HandOffAct, label: string, primary = false, className?: string) => (
    <Button
      variant={primary ? "primary" : undefined}
      className={className}
      loading={isPending && variables === what}
      disabled={isPending}
      onClick={() => act(what)}
    >
      {label}
    </Button>
  );
  return (
    <>
      <PageHeader
        title={title}
        meta={[where, now].filter(Boolean).join(" · ")}
        actions={
          handOff.mine && (
            <>
              {button("leave", t("call.leave"))}
              {button("given_up", t("browser.inCard.giveUp"))}
              {button("done", t("browser.inCard.done"), true)}
            </>
          )
        }
      />
      <div className="wa-handoff">
        <p className="wa-handoff__doing">{inlineWords(handOff.doing, "handoff")}</p>
        {waits && <div className="ac-acts">{button("take", t("desktop.takeover"), true, "wa-handoff__take")}</div>}
        {handOff.mine && (
          <Locked when={isPending}>
            <InHand id={handOff.id} app={handOff.app.name} />
          </Locked>
        )}
      </div>
    </>
  );
}

/** The page while I have control of it. */
function InHand({ id, app }: { id: string; app: string }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const api = useApi();
  const toast = useToast();
  const { refetch } = useAppHandOff(org.id, id);
  const sight: BrowserSight = useBrowserSight(id, (not) => api.workspaceApps.lookAtHandOff(org.id, id, not));
  const over = sight.over !== null;
  // Somebody has it by now, or it is over: its row says which.
  useEffect(() => {
    if (over) void refetch();
  }, [over, refetch]);
  const press = useBrowserPresses((does) => api.workspaceApps.pressOnHandOff(org.id, id, does), {
    kept: () => toast.show(t("workspaceApps.handOff.typed")),
    failed: (error) => {
      toast.show(errorText(t, error), "error");
      void refetch();
    },
  });
  const paste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) void press({ events: pasteEvents(text) });
    } catch {
      toast.show(t("browser.inCard.pasteBlocked", { keys: shortcut("V") }), "error");
    }
  };
  if (over) return null;
  return (
    <>
      <div className="ac-acts">
        <Button size="sm" icon="chevronLeft" onClick={() => void press({ events: [], back: true })}>
          {t("browser.inCard.navBack")}
        </Button>
        <Button size="sm" title={t("browser.inCard.pasteHint")} onClick={() => void paste()}>
          {t("browser.inCard.paste")}
        </Button>
      </div>
      <BrowserStage sight={sight} app={app} send={(events) => void press({ events })} />
      <p className="wa-handoff__note">
        {t("browser.inCard.typeHint")} {t("workspaceApps.handOff.typed")}
      </p>
    </>
  );
}
