import {
  useAgents,
  useAnswerAppRequest,
  useAppComputers,
  useChannels,
  useDriveFolders,
  useMembers,
  useRoles,
  useWorkspaceAppRequest,
  useWorkspaceAppRequestSkill,
  useWorkspaceApprovalsLevel,
  type WorkspaceAppReachApproval,
  type WorkspaceAppReachPiece,
  type WorkspaceAppReachRequest,
} from "@agenteschat/client";
import { errorText, isGone } from "@agenteschat/client/lib/errors";
import { WORK_LEVELS, workerChoices } from "@agenteschat/client/lib/workspace-app-agents";
import { computerChoices } from "@agenteschat/client/lib/workspace-app-browsers";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  channelChoices,
  EVERYONE_FILES,
  folderChoices,
  privateChannels,
} from "@agenteschat/client/lib/workspace-app-places";
import {
  type AgentPiece,
  askWhom,
  type BrowserPiece,
  choosesHistory,
  fieldsSaid,
  isPicked,
  newerText,
  type PersonPiece,
  type PlacePiece,
  pieceNotes,
  pieceTitle,
  type ReachNames,
  reachAsker,
  reachGroups,
  reachStanding,
  reachTitle,
  staleText,
  sweepOf,
  type ToolPiece,
  useReachTicks,
} from "@agenteschat/client/lib/workspace-app-reach";
import { appToolChoices, appToolKindWords, asksNobodyLine } from "@agenteschat/client/lib/workspace-app-tools";
import { useMemo } from "react";
import { useTranslation } from "react-i18next";
import { StyleSheet, View } from "react-native";
import {
  AppMark,
  Button,
  CARD_PAD,
  Chip,
  EmptyState,
  GroupedFooter,
  GroupedHeader,
  GroupedList,
  GroupedRow,
  Icon,
  ROW_TILE,
  SkeletonList,
  useToast,
} from "@/ui";
import { router } from "@/ui/navigation";
import { SPACE } from "@/ui/rhythm";
import { MessageText } from "../chat/MessageText";
import { appAccountHref, appRequestHref } from "../links/logic";
import { Gap, SettingsPage } from "../settings/parts";
import { LoadFailed } from "../shared/FirstUse";
import { useColors, useDirectory, useMeId, useOrgId } from "../shared/hooks";
import { pickOne } from "../shared/PickerSheet";

/** Who is who in what an app asks. */
export function useReachNames(): ReachNames {
  const { t } = useTranslation();
  const dir = useDirectory();
  const meId = useMeId();
  const roles = useRoles(useOrgId()).data?.roles;
  return useMemo(
    () => ({
      meId,
      person: (id) => dir.memberById.get(id)?.name ?? t("channel.unknownPerson"),
      agent: (id) => dir.anyAgent(id)?.name ?? t("channel.unknownAgent"),
      role: (id) => roles?.find((role) => role.id === id)?.name,
    }),
    [meId, dir, roles, t],
  );
}

/**
 * What a Workspace app asks to reach (ADR 0401 §4), as the web's card on a screen of its own: each thing ticked by itself
 * and one button for the ticked ones, docked under them. Whoever can't decide it sends it to who does.
 */
export function AppRequestScreen({ id }: { id: string }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const { data: request, error, refetch } = useWorkspaceAppRequest(orgId, id);
  if (request?.status === "pending") return <Open key={request.id} request={request} />;
  return (
    <SettingsPage title={t("workspaceApps.share.what")}>
      {request ? (
        <Over request={request} />
      ) : isGone(error) ? (
        <EmptyState size="inline" title={t("errors.said.gone")} />
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={4} />
      )}
    </SettingsPage>
  );
}

/** Which app asks, for whom, and where the request stands. */
function Head({ request, names }: { request: WorkspaceAppReachRequest; names: ReachNames }) {
  const { t } = useTranslation();
  const { app, why } = request;
  const newer = request.status === "pending" ? newerText(t, request) : null;
  return (
    <>
      <Gap />
      <GroupedList>
        <GroupedRow
          leading={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={ROW_TILE} />}
          label={reachTitle(t, request)}
          labelLines={0}
          sub={reachAsker(t, request, names)}
          subLines={0}
          belowText={reachStanding(t, request, names)}
        />
      </GroupedList>
      {why ? <GroupedFooter>{why}</GroupedFooter> : null}
      {newer ? <GroupedFooter>{newer}</GroupedFooter> : null}
    </>
  );
}

/** Decided, taken back or out of date: how it ended, and what became of each thing. */
function Over({ request }: { request: WorkspaceAppReachRequest }) {
  const { t } = useTranslation();
  const c = useColors();
  const names = useReachNames();
  const { status, next, approved, pieces } = request;
  const stale = status === "superseded";
  return (
    <>
      <Head request={request} names={names} />
      {stale ? <GroupedFooter>{staleText(t, request)}</GroupedFooter> : null}
      {stale && next ? (
        <>
          <Gap />
          <Button
            variant="secondary"
            wide
            label={t("workspaceApps.reach.next")}
            onPress={() => router.replace(appRequestHref(next.id))}
          />
        </>
      ) : null}
      {!stale && pieces.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.reach.asked")}</GroupedHeader>
          <GroupedList>
            {pieces.map((piece) => {
              const yes = approved.includes(piece.id);
              return (
                <GroupedRow
                  key={piece.id}
                  leading={<Icon name={yes ? "check" : "x"} size={18} color={yes ? c.ok : c.faint} />}
                  leadingSaid={t(yes ? "workspaceApps.reach.approved" : "workspaceApps.reach.declined")}
                  label={pieceTitle(t, piece, names)}
                  labelLines={0}
                />
              );
            })}
          </GroupedList>
        </>
      ) : null}
    </>
  );
}

function Open({ request }: { request: WorkspaceAppReachRequest }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const toast = useToast();
  const names = useReachNames();
  const hand = useReachTicks(request);
  const channels = useChannels(orgId).data ?? [];
  const answer = useAnswerAppRequest(orgId, request.id);
  const { decides, sent } = request;
  const alone = asksNobodyLine(t, hand.toolChoices(), useWorkspaceApprovalsLevel(orgId));
  const busy = answer.isPending;
  const asked = busy ? answer.variables : undefined;
  const approving = Array.isArray(asked) && asked.length > 0;
  const failed = (error: unknown) => toast({ title: errorText(t, error), icon: "x" });
  const say = (what: "send" | "withdraw" | WorkspaceAppReachApproval[]) => answer.mutate(what, { onError: failed });
  const approve = () => {
    const [account, ...then] = hand.toConnect();
    answer.mutate(hand.approvals(privateChannels(channels)), {
      onError: failed,
      // This screen, which then says what was decided, is under it.
      onSuccess: () => account !== undefined && router.push(appAccountHref(request.app.id, account, then)),
    });
  };
  const buttons = decides ? (
    <>
      <Button
        variant="primary"
        wide
        label={
          hand.boxed ? t("workspaceApps.reach.approveCount", { count: hand.count }) : t("workspaceApps.reach.approve")
        }
        disabled={hand.count === 0 || busy}
        loading={approving}
        onPress={approve}
      />
      <Button
        variant="secondary"
        wide
        label={t("talkAsk.notNow")}
        disabled={busy}
        loading={Boolean(asked) && !approving}
        onPress={() => say([])}
      />
    </>
  ) : (
    <>
      {sent ? null : (
        <Button
          variant="primary"
          wide
          wrap
          label={askWhom(t, request)}
          disabled={busy}
          loading={asked === "send"}
          onPress={() => say("send")}
        />
      )}
      <Button
        variant="secondary"
        wide
        label={t("workspaceApps.reach.withdraw")}
        disabled={busy}
        loading={asked === "withdraw"}
        onPress={() => say("withdraw")}
      />
    </>
  );
  return (
    <SettingsPage
      title={t("workspaceApps.share.what")}
      locked={busy}
      bottom={<View style={styles.buttons}>{buttons}</View>}
    >
      <Head request={request} names={names} />
      {reachGroups(request.pieces).map(({ kind, pieces }) => {
        const by = decides && kind ? sweepOf(pieces, hand.ticks) : null;
        return (
          <View key={kind}>
            {kind ? (
              <GroupedHeader
                aside={
                  by ? (
                    <Button
                      variant="text"
                      size="sm"
                      label={t(`workspaceApps.reach.${by}All`)}
                      onPress={() => hand.sweep(pieces)}
                    />
                  ) : undefined
                }
              >
                {t(`workspaceApps.reach.groups.${kind}`)}
              </GroupedHeader>
            ) : (
              <Gap />
            )}
            <GroupedList>
              {pieces.flatMap((piece) => [
                decides && isPicked(piece) ? (
                  <PlacePieceRow key={piece.id} piece={piece} names={names} hand={hand} />
                ) : decides && piece.kind === "agent" ? (
                  <AgentPieceRow key={piece.id} piece={piece} names={names} hand={hand} />
                ) : decides && piece.kind === "person" ? (
                  <PersonPieceRow key={piece.id} piece={piece} names={names} hand={hand} />
                ) : decides && piece.kind === "browser" ? (
                  <BrowserPieceRow key={piece.id} piece={piece} names={names} hand={hand} />
                ) : (
                  <Piece key={piece.id} piece={piece} names={names} hand={decides ? hand : null} />
                ),
                ...(decides && isPicked(piece) && choosesHistory(piece, hand.pickOf(piece))
                  ? [<HowFar key={`far ${piece.id}`} piece={piece} hand={hand} />]
                  : []),
                ...(decides && piece.kind === "agent"
                  ? [<WhatItMayDo key={`level ${piece.id}`} piece={piece} hand={hand} />]
                  : []),
              ])}
            </GroupedList>
          </View>
        );
      })}
      {alone ? <GroupedFooter>{alone}</GroupedFooter> : null}
      {request.skills.length > 0 ? (
        <>
          <GroupedHeader>{t("workspaceApps.reach.skills")}</GroupedHeader>
          <GroupedList>
            {request.skills.map(({ name, description }) => (
              <GroupedRow
                key={name}
                label={name}
                labelLines={0}
                sub={description}
                subLines={0}
                chevron
                onPress={() => router.push(appRequestHref(request.id, name))}
              />
            ))}
          </GroupedList>
        </>
      ) : null}
    </SettingsPage>
  );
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
  const on = hand?.ticks.has(piece.id) ?? true;
  const note = pieceNotes(t, piece).join("\n");
  const tool = piece.kind === "tool" ? piece : null;
  const words = (choice: ToolPiece["choice"]) => t(`workspaceApps.tools.choice.${choice}`);
  const pick = async (one: ToolPiece) => {
    const choices = appToolChoices(one);
    const picked = await pickOne({
      title: t("workspaceApps.tools.choice.label", { tool: one.title }),
      value: hand?.choiceOf(one) ?? one.choice,
      options: choices.map((key) => ({ key, label: words(key) })),
    });
    const choice = choices.find((key) => key === picked);
    if (choice) hand?.choose(one.id, choice);
  };
  // One it uses already is connected, or its owner was told.
  const account = piece.kind === "account" && !piece.adds ? piece.account : null;
  const isNow = hand?.connectsNow(piece.id) ?? true;
  const when = (now: boolean) => t(`workspaceApps.reach.account${now ? "Now" : "Later"}`);
  const pickWhen = async (title: string) => {
    const picked = await pickOne({
      title,
      value: String(isNow),
      options: [true, false].map((now) => ({ key: String(now), label: when(now) })),
    });
    if (picked) hand?.connectNow(piece.id, picked === "true");
  };
  return (
    <GroupedRow
      label={pieceTitle(t, piece, names)}
      labelLines={0}
      {...(tool ? { sub: `${appToolKindWords(t, tool.does)} · ${tool.description}`, subLines: 0 } : {})}
      {...(piece.anywhere
        ? {
            below: <Chip icon="info" tone="wait" label={t("workspaceApps.reach.anywhere")} />,
            belowText: note,
            subLines: 0,
          }
        : note
          ? { sub: note, subLines: 0 }
          : {})}
      {...(hand?.boxed
        ? { checked: on, many: true, disabled: hand.held(piece), onPress: () => hand.tick(piece.id, !on) }
        : {})}
      {...(tool && hand
        ? {
            action: {
              label: words(hand.choiceOf(tool)),
              said: t("workspaceApps.tools.choice.label", { tool: tool.title }),
              disabled: !on,
              onPress: () => void pick(tool),
            },
          }
        : tool
          ? { value: words(tool.choice), wholeValue: true }
          : account && hand
            ? {
                action: {
                  label: when(isNow),
                  said: t("workspaceApps.reach.accountWhen", { account }),
                  disabled: !on,
                  onPress: () => void pickWhen(t("workspaceApps.reach.accountWhen", { account })),
                },
              }
            : {})}
    />
  );
}

type Hand = ReturnType<typeof useReachTicks>;

/** A place it asks to read (ADR 0409 §6): which channel or folder is picked in a sheet, and picking it ticks it. */
function PlacePieceRow({ piece, names, hand }: { piece: PlacePiece; names: ReachNames; hand: Hand }) {
  const { t } = useTranslation();
  const orgId = useOrgId();
  const isFolder = piece.is === "folder";
  const channels = useChannels(orgId);
  const folders = useDriveFolders(orgId, isFolder);
  const list = isFolder ? folders : channels;
  const choices = isFolder ? folderChoices(t, folders.data ?? []) : channelChoices(channels.data ?? []);
  const picked = choices.find(({ id }) => id === hand.pickOf(piece));
  const title = t(`workspaceApps.reach.${isFolder ? "pickFolder" : "pickChannel"}`);
  // What didn't load is asked for again by the same tap.
  const pick = async () => {
    if (!list.data && !(await list.refetch()).data) return;
    const id = await pickOne({
      title,
      value: picked?.id,
      options: choices.map(({ id, name, within, private: isPrivate }) => ({
        key: id,
        label: name,
        labelLines: 0,
        leading: {
          kind: "icon" as const,
          name: isFolder ? (id === EVERYONE_FILES ? "audienceEveryone" : "drive") : isPrivate ? "lock" : "hash",
        },
        ...(within ? { sub: within, subLines: 0 } : {}),
      })),
    });
    if (id) hand.pick(piece.id, id);
  };
  const on = hand.ticks.has(piece.id);
  const notes = [...pieceNotes(t, piece), ...(picked?.private ? [t("workspaceApps.reach.privateLine")] : [])];
  return (
    <GroupedRow
      label={pieceTitle(t, piece, names)}
      labelLines={0}
      sub={notes.join("\n")}
      subLines={0}
      {...(hand.boxed
        ? { checked: on, many: true, onPress: () => (picked ? hand.tick(piece.id, !on) : void pick()) }
        : {})}
      action={{
        label: picked ? (isFolder ? picked.name : `#${picked.name}`) : title,
        said: `${title}: ${piece.label}`,
        onPress: () => void pick(),
      }}
    />
  );
}

/** Under a channel it asks the history of: whether it reads that too, or from now on. */
function HowFar({ piece, hand }: { piece: PlacePiece; hand: Hand }) {
  const { t } = useTranslation();
  const title = t("workspaceApps.reach.howFar", { label: fieldsSaid(t, [piece.label]) });
  const said = { now: t("workspaceApps.reach.fromNow"), history: t("workspaceApps.reach.history") };
  const far = hand.readsHistory(piece) ? "history" : "now";
  const pick = async () => {
    const picked = await pickOne({
      title,
      value: far,
      options: (["now", "history"] as const).map((key) => ({ key, label: said[key] })),
    });
    if (picked) hand.readHistory(piece.id, picked === "history");
  };
  return (
    <GroupedRow
      label={title}
      labelLines={0}
      action={{ label: said[far], said: title, disabled: !hand.pickOf(piece), onPress: () => void pick() }}
    />
  );
}

/** An agent it asks to give work to (ADR 0409 §12): which one is picked in a sheet, and picking it ticks it. */
function AgentPieceRow({ piece, names, hand }: { piece: AgentPiece; names: ReachNames; hand: Hand }) {
  const { t } = useTranslation();
  const agents = useAgents(useOrgId());
  const picked = agents.data?.find(({ id }) => id === hand.pickOf(piece));
  const title = t("workspaceApps.reach.pickAgent");
  // What didn't load is asked for again by the same tap.
  const pick = async () => {
    const list = agents.data ?? (await agents.refetch()).data;
    if (!list) return;
    const id = await pickOne({
      title,
      value: picked?.id,
      options: workerChoices(list).map(({ id, name, handle }) => ({
        key: id,
        label: name,
        labelLines: 0,
        sub: `@${handle}`,
        leading: { kind: "agent" as const, agentId: id },
      })),
    });
    if (id) hand.pick(piece.id, id);
  };
  const on = hand.ticks.has(piece.id);
  return (
    <GroupedRow
      label={pieceTitle(t, piece, names)}
      labelLines={0}
      sub={pieceNotes(t, piece).join("\n")}
      subLines={0}
      {...(hand.boxed
        ? { checked: on, many: true, onPress: () => (picked ? hand.tick(piece.id, !on) : void pick()) }
        : {})}
      action={{ label: picked?.name ?? title, said: `${title}: ${piece.label}`, onPress: () => void pick() }}
    />
  );
}

/** Whom it may ask to come to a page of its browser (ADR 0411 §10), picked in a sheet by whoever approves it. */
function PersonPieceRow({ piece, names, hand }: { piece: PersonPiece; names: ReachNames; hand: Hand }) {
  const { t } = useTranslation();
  const members = useMembers(useOrgId()).data ?? [];
  const picked = members.find(({ userId }) => userId === hand.pickOf(piece));
  const title = t("workspaceApps.reach.pickPerson");
  const pick = async () => {
    const id = await pickOne({
      title,
      value: picked?.userId,
      search: true,
      options: members.map(({ userId, name, handle }) => ({
        key: userId,
        label: name,
        labelLines: 0,
        ...(handle ? { sub: `@${handle}` } : {}),
        leading: { kind: "person" as const, userId },
      })),
    });
    if (id) hand.pick(piece.id, id);
  };
  const on = hand.ticks.has(piece.id);
  return (
    <GroupedRow
      label={pieceTitle(t, piece, names)}
      labelLines={0}
      sub={pieceNotes(t, piece).join("\n")}
      subLines={0}
      {...(hand.boxed
        ? { checked: on, many: true, onPress: () => (picked ? hand.tick(piece.id, !on) : void pick()) }
        : {})}
      action={{ label: picked?.name ?? title, said: `${title}: ${piece.label}`, onPress: () => void pick() }}
    />
  );
}

/**
 * A browser it asks to drive (ADR 0411 §2): which connected computer it runs on is picked in a sheet, where one that opens
 * none for apps says why. Whether a computer lets apps is changed on its page on the web.
 */
function BrowserPieceRow({ piece, names, hand }: { piece: BrowserPiece; names: ReachNames; hand: Hand }) {
  const { t } = useTranslation();
  const computers = useAppComputers(useOrgId());
  const picked = computerChoices(t, computers.data ?? [], hand.showsCertificate).find(
    ({ id }) => id === hand.pickOf(piece),
  );
  const title = t("missions.pinned.chooseComputer");
  const none = computers.data?.length === 0;
  // What didn't load is asked for again by the same tap.
  const pick = async () => {
    const list = computers.data ?? (await computers.refetch()).data;
    if (!list || list.length === 0) return;
    const id = await pickOne({
      title,
      value: picked?.id,
      options: computerChoices(t, list, hand.showsCertificate).map(({ id, name, note, held }) => ({
        key: id,
        label: name,
        labelLines: 0,
        leading: { kind: "icon" as const, name: "laptop" as const },
        disabled: held,
        ...(note ? { sub: note, subLines: 0 } : {}),
      })),
    });
    if (id) hand.pickComputer(piece.id, id);
  };
  const on = hand.ticks.has(piece.id);
  // The one it has, that opens none any more.
  const notes = [...pieceNotes(t, piece), ...(picked?.held && picked.note ? [picked.note] : [])];
  return (
    <GroupedRow
      label={pieceTitle(t, piece, names)}
      labelLines={0}
      sub={notes.join("\n")}
      subLines={0}
      {...(hand.boxed
        ? {
            ...{ checked: on, many: true, disabled: none },
            onPress: () => (picked && !hand.held(piece) ? hand.tick(piece.id, !on) : void pick()),
          }
        : {})}
      action={{
        label: picked?.name ?? (none ? t("computer.target.none") : title),
        said: `${title}: ${piece.label}`,
        disabled: none,
        onPress: () => void pick(),
      }}
    />
  );
}

/** Under an agent it gives work to: whether that agent only looks, or may act too. */
function WhatItMayDo({ piece, hand }: { piece: AgentPiece; hand: Hand }) {
  const { t } = useTranslation();
  const title = t("workspaceApps.work.level");
  const level = hand.levelOf(piece);
  const pick = async () => {
    const picked = await pickOne({
      title,
      value: level,
      options: WORK_LEVELS.map((key) => ({ key, label: t(`workspaceApps.work.${key}`) })),
    });
    if (picked) hand.setLevel(piece.id, picked === "act" ? "act" : "look");
  };
  return (
    <GroupedRow
      label={title}
      labelLines={0}
      {...(level === "act" ? { sub: t("workspaceApps.work.actLine"), subLines: 0 } : {})}
      action={{
        label: t(`workspaceApps.work.${level}`),
        said: `${title}: ${piece.label}`,
        disabled: !hand.pickOf(piece),
        onPress: () => void pick(),
      }}
    />
  );
}

/** An App skill that comes with the tools, read before anything is approved. */
export function AppRequestSkillScreen({ id, skill }: { id: string; skill: string }) {
  const { data, error, refetch } = useWorkspaceAppRequestSkill(useOrgId(), id, skill);
  return (
    <SettingsPage title={skill}>
      <Gap />
      {data ? (
        <GroupedList>
          <View style={styles.page}>
            <MessageText body={data.text} />
          </View>
        </GroupedList>
      ) : error ? (
        <LoadFailed onRetry={() => void refetch()} />
      ) : (
        <SkeletonList rows={3} />
      )}
    </SettingsPage>
  );
}

const styles = StyleSheet.create({
  buttons: { gap: SPACE[2] },
  page: { padding: CARD_PAD },
});
