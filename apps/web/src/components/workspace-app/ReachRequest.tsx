import {
  useAnswerAppRequest,
  useChannels,
  useWorkspaceAppRequest,
  useWorkspaceAppRequestSkill,
  useWorkspaceApprovalsLevel,
  type WorkspaceAppReachApproval,
  type WorkspaceAppReachPiece,
  type WorkspaceAppReachRequest,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import { privateChannels } from "@agenteschat/client/lib/workspace-app-places";
import {
  askWhom,
  isPicked,
  newerText,
  pieceNotes,
  pieceTitle,
  type ReachNames,
  reachAsker,
  reachGroups,
  reachStanding,
  reachTitle,
  staleText,
  sweepOf,
  useReachTicks,
} from "@agenteschat/client/lib/workspace-app-reach";
import { appToolChoices, appToolKindWords, asksNobodyLine } from "@agenteschat/client/lib/workspace-app-tools";
import {
  AppMark,
  ApprovalCard,
  Button,
  Checkbox,
  Chip,
  Dialog,
  DialogBody,
  Disclosure,
  GroupHeading,
  Icon,
  type IconName,
  Locked,
  Select,
} from "@agenteschat/ui";
import { type ReactNode, Suspense, useId, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingLine, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useDirectory } from "@/hooks/useDirectory";
import { Markdown } from "@/lib/markdown";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { AgentPick } from "./AgentPick";
import { BrowserPick } from "./BrowserPick";
import { ConnectAccount } from "./dialogs";
import { PersonPick } from "./PersonPick";
import { PlacePick } from "./PlacePick";
import "./reach-request.css";

/** Who is who in what an app asks. */
export function useReachNames(): ReachNames {
  const { t } = useTranslation();
  const { org, me } = useOrg();
  const dir = useDirectory(org.id);
  return useMemo(
    () => ({
      meId: me.user.id,
      person: (id) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson"),
      agent: (id) => dir.anyAgent(id)?.name ?? t("channel.unknownAgent"),
      role: dir.roleName,
    }),
    [me.user.id, dir, t],
  );
}

/**
 * What a Workspace app asks to reach (ADR 0401 §4): a card that names one Version and lists each thing with its own box,
 * and one button for the ticked ones. Whoever can't decide it sends it to who does. One that something else took the place
 * of says so, and leads there. `gone`: what stands in its place where there is no such request for the reader.
 */
export function ReachRequest({ id, wide, gone = null }: { id: string; wide?: boolean; gone?: ReactNode }) {
  const { org } = useOrg();
  // The one that took its place, looked at right here.
  const [next, setNext] = useState<{ of: string; id: string } | null>(null);
  const shown = next?.of === id ? next.id : id;
  const { data: request, error, refetch } = useWorkspaceAppRequest(org.id, shown);
  // The accounts whoever approved them connects now, one after another.
  const [connecting, setConnecting] = useState<string[]>([]);
  if (!request) {
    if (!error) return <LoadingLine width={260} />;
    return isGone(error) ? gone : <ErrorState error={error} onRetry={() => void refetch()} />;
  }
  const [account] = connecting;
  return (
    <>
      {request.status === "pending" ? (
        <Open key={request.id} request={request} wide={wide} onConnect={setConnecting} />
      ) : (
        <Over request={request} wide={wide} onNext={(to) => setNext({ of: id, id: to })} />
      )}
      {account !== undefined && (
        <Suspense fallback={null}>
          <ConnectAccount
            key={account}
            app={request.app}
            account={account}
            onClose={() => setConnecting([])}
            onDone={() => setConnecting(connecting.slice(1))}
          />
        </Suspense>
      )}
    </>
  );
}

/** What an app asks, over whatever led to it. */
export function RequestDialog({ id, onClose }: { id: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={t("workspaceApps.share.what")}
      closeLabel={t("common.close")}
    >
      <DialogBody>
        <ReachRequest id={id} wide gone={t("errors.said.gone")} />
      </DialogBody>
    </Dialog>
  );
}

const Mark = ({ app }: { app: WorkspaceAppReachRequest["app"] }) => (
  <AppMark color={workspaceAppColor(app.id)} name={app.name} size={20} />
);

/** Decided, taken back or out of date: how it ended, and what it asked behind a fold. */
function Over({
  request,
  wide,
  onNext,
}: {
  request: WorkspaceAppReachRequest;
  wide?: boolean;
  onNext: (id: string) => void;
}) {
  const { t } = useTranslation();
  const names = useReachNames();
  const { status, next, approved, pieces } = request;
  const stale = status === "superseded";
  return (
    <ApprovalCard
      compact
      wide={wide}
      status={status === "approved" ? "approved" : "refused"}
      avatar={<Mark app={request.app} />}
      who={<b>{reachTitle(t, request)}</b>}
      statusLabel={reachStanding(t, request, names)}
      title={stale ? staleText(t, request) : undefined}
      action={
        !stale &&
        pieces.length > 0 && (
          <Disclosure summary={t("workspaceApps.reach.asked")}>
            <ul className="wa-reach__list">
              {pieces.map((piece) => {
                const yes = approved.includes(piece.id);
                return (
                  <li key={piece.id} className="wa-reach__was ac-iconline">
                    <Icon
                      name={yes ? "check" : "close"}
                      size={16}
                      tone={yes ? "ok" : "muted"}
                      label={t(yes ? "workspaceApps.reach.approved" : "workspaceApps.reach.declined")}
                    />
                    <span>{softBreaks(pieceTitle(t, piece, names), "._")}</span>
                  </li>
                );
              })}
            </ul>
          </Disclosure>
        )
      }
      actions={
        stale &&
        next && (
          <Button size="sm" onClick={() => onNext(next.id)}>
            {t("workspaceApps.reach.next")}
          </Button>
        )
      }
    />
  );
}

function Open({
  request,
  wide,
  onConnect,
}: {
  request: WorkspaceAppReachRequest;
  wide?: boolean;
  /** Approved, with these accounts to connect now. */
  onConnect: (accounts: string[]) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const names = useReachNames();
  const hand = useReachTicks(request);
  const channels = useChannels(org.id).data ?? [];
  const answer = useAnswerAppRequest(org.id, request.id);
  const { pieces, decides, why, sent } = request;
  const newer = newerText(t, request);
  const groups = reachGroups(pieces);
  const long = groups[0]?.kind !== null;
  const alone = asksNobodyLine(t, hand.toolChoices(), useWorkspaceApprovalsLevel(org.id));
  const say = (what: "send" | "withdraw" | WorkspaceAppReachApproval[]) =>
    answer.mutate(what, { onError: (error) => toast.show(errorText(t, error), "error") });
  const approve = () => {
    const accounts = hand.toConnect();
    answer
      .mutateAsync(hand.approvals(privateChannels(channels)))
      .then(() => onConnect(accounts))
      .catch((error: unknown) => toast.show(errorText(t, error), "error"));
  };
  const asked = answer.isPending ? answer.variables : undefined;
  const approving = Array.isArray(asked) && asked.length > 0;
  const buttons = decides ? (
    <>
      <Button
        size="sm"
        variant="primary"
        disabled={hand.count === 0 || answer.isPending}
        loading={approving}
        onClick={approve}
      >
        {hand.boxed ? t("workspaceApps.reach.approveCount", { count: hand.count }) : t("workspaceApps.reach.approve")}
      </Button>
      <Button size="sm" disabled={answer.isPending} loading={Boolean(asked) && !approving} onClick={() => say([])}>
        {t("talkAsk.notNow")}
      </Button>
    </>
  ) : (
    <>
      {!sent && (
        <Button
          size="sm"
          variant="primary"
          disabled={answer.isPending}
          loading={asked === "send"}
          onClick={() => say("send")}
        >
          {askWhom(t, request)}
        </Button>
      )}
      <Button size="sm" disabled={answer.isPending} loading={asked === "withdraw"} onClick={() => say("withdraw")}>
        {t("workspaceApps.reach.withdraw")}
      </Button>
    </>
  );
  return (
    <ApprovalCard
      wide={wide}
      status="waiting"
      avatar={<Mark app={request.app} />}
      who={reachAsker(t, request, names)}
      statusLabel={reachStanding(t, request, names)}
      title={reachTitle(t, request)}
      action={
        <Locked when={answer.isPending}>
          <div className="wa-reach">
            {why && <p className="wa-reach__why">{why}</p>}
            {newer && <p className="wa-reach__note">{newer}</p>}
            {groups.map(({ kind, pieces: some }) => {
              const by = decides && kind ? sweepOf(some, hand.ticks) : null;
              return (
                <div key={kind} className="wa-reach__group">
                  {kind && (
                    <GroupHeading
                      level={4}
                      title={t(`workspaceApps.reach.groups.${kind}`)}
                      count={some.length}
                      aside={
                        by && (
                          <Button variant="link" onClick={() => hand.sweep(some)}>
                            {t(`workspaceApps.reach.${by}All`)}
                          </Button>
                        )
                      }
                    />
                  )}
                  <ul className="wa-reach__list">
                    {some.map((piece) => (
                      <Piece key={piece.id} piece={piece} names={names} hand={decides ? hand : null} />
                    ))}
                  </ul>
                </div>
              );
            })}
            {alone && <p className="wa-reach__note">{alone}</p>}
            {request.skills.length > 0 && <Skills request={request} />}
            {/* A long list keeps its buttons in sight, at the foot of whatever scrolls it. */}
            {long && (
              <div className="wa-reach__foot ac-acts">
                {buttons}
                {decides && (
                  <span className="wa-reach__note">
                    {t("workspaceApps.reach.ticked", { count: hand.count, total: pieces.length })}
                  </span>
                )}
              </div>
            )}
          </div>
        </Locked>
      }
      actions={long ? undefined : buttons}
    />
  );
}

const ICONS: Record<Exclude<WorkspaceAppReachPiece["kind"], "place" | "makes">, IconName> = {
  account: "key",
  host: "globe",
  web: "globe",
  browser: "computer",
  person: "person",
  webhook: "link",
  listener: "repeat",
  view: "eye",
  audience: "audiencePeople",
  notify: "bell",
  tool: "agent",
  agent: "agent",
};
const MAKES = { files: "drive", pages: "book", tasks: "issues" } as const satisfies Record<string, IconName>;
const PLACES = { channel: "channel", folder: "drive", wiki: "book" } as const satisfies Record<string, IconName>;
function iconOf(piece: WorkspaceAppReachPiece): IconName {
  if (piece.kind === "place") return PLACES[piece.is];
  if (piece.kind === "makes") return MAKES[piece.what];
  return piece.kind === "audience" && piece.who.type === "everyone" ? "audienceEveryone" : ICONS[piece.kind];
}

/** One thing it asks. `hand`: of whoever decides, who ticks it and chooses how a tool asks. */
function Piece({
  piece,
  names,
  hand,
}: {
  piece: WorkspaceAppReachPiece;
  names: ReachNames;
  hand: ReturnType<typeof useReachTicks> | null;
}) {
  const { t } = useTranslation();
  const id = useId();
  const boxed = hand?.boxed ?? false;
  const on = hand?.ticks.has(piece.id) ?? true;
  const title = pieceTitle(t, piece, names);
  const notes = pieceNotes(t, piece);
  const tool = piece.kind === "tool" ? piece : null;
  // One it uses already is connected, or its owner was told.
  const account = piece.kind === "account" && !piece.adds ? piece.account : null;
  return (
    <li
      className="wa-reach__piece"
      data-off={!on || undefined}
      data-choice={tool || (account && hand) ? "" : undefined}
    >
      <span className="wa-reach__box">
        {boxed ? (
          <Checkbox
            id={id}
            checked={on}
            disabled={hand?.held(piece)}
            onCheckedChange={(tick) => hand?.tick(piece.id, tick)}
          />
        ) : (
          <Icon name={iconOf(piece)} size={16} tone="muted" />
        )}
      </span>
      <div className="wa-reach__text">
        <div className="wa-reach__line ac-actline">
          <span className="wa-reach__title">
            {boxed ? <label htmlFor={id}>{softBreaks(title, "._")}</label> : softBreaks(title, "._")}
            {piece.anywhere && (
              <Chip tone="waiting" icon="alert">
                {t("workspaceApps.reach.anywhere")}
              </Chip>
            )}
          </span>
          {tool &&
            (hand ? (
              <Select
                size="sm"
                aria-label={t("workspaceApps.tools.choice.label", { tool: tool.title })}
                value={hand.choiceOf(tool)}
                disabled={!on}
                options={appToolChoices(tool).map((value) => ({
                  value,
                  label: t(`workspaceApps.tools.choice.${value}`),
                }))}
                onValueChange={(choice) => hand.choose(piece.id, choice)}
              />
            ) : (
              <span className="wa-reach__note">{t(`workspaceApps.tools.choice.${tool.choice}`)}</span>
            ))}
          {account && hand && (
            <Select
              size="sm"
              aria-label={t("workspaceApps.reach.accountWhen", { account })}
              value={hand.connectsNow(piece.id) ? "now" : "later"}
              disabled={!on}
              options={[
                { value: "now", label: t("workspaceApps.reach.accountNow") },
                { value: "later", label: t("workspaceApps.reach.accountLater") },
              ]}
              onValueChange={(when) => hand.connectNow(piece.id, when === "now")}
            />
          )}
        </div>
        {notes.map((note) => (
          <p key={note} className="wa-reach__note">
            {softBreaks(note, "._")}
          </p>
        ))}
        {hand && isPicked(piece) && <PlacePick piece={piece} hand={hand} />}
        {hand && piece.kind === "agent" && <AgentPick piece={piece} hand={hand} />}
        {hand && piece.kind === "person" && <PersonPick piece={piece} hand={hand} />}
        {hand && piece.kind === "browser" && <BrowserPick piece={piece} hand={hand} />}
        {tool && (
          <p className="wa-reach__note">
            <b>{appToolKindWords(t, tool.does)}</b> {tool.description}
          </p>
        )}
      </div>
    </li>
  );
}

/** The App skills that come with the tools, each opened to read before anything is approved. */
function Skills({ request }: { request: WorkspaceAppReachRequest }) {
  const { t } = useTranslation();
  const [open, setOpen] = useState<WorkspaceAppReachRequest["skills"][number] | null>(null);
  return (
    <div className="wa-reach__skills">
      <span className="wa-reach__note">{t("workspaceApps.reach.skills")}</span>
      {request.skills.map((skill) => (
        <Button key={skill.name} variant="link" onClick={() => setOpen(skill)}>
          {skill.name}
        </Button>
      ))}
      {open && (
        <Dialog
          open
          onOpenChange={(on) => !on && setOpen(null)}
          title={open.name}
          description={open.description}
          closeLabel={t("common.close")}
        >
          <DialogBody>
            <SkillText requestId={request.id} name={open.name} />
          </DialogBody>
        </Dialog>
      )}
    </div>
  );
}

function SkillText({ requestId, name }: { requestId: string; name: string }) {
  const { org } = useOrg();
  const { data, error, refetch } = useWorkspaceAppRequestSkill(org.id, requestId, name);
  if (data) return <Markdown source={data.text} />;
  return error ? <ErrorState error={error} onRetry={() => void refetch()} /> : <LoadingList count={3} avatar={false} />;
}
