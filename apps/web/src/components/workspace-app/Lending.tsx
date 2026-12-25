import { useWorkspaceAppAccounts } from "@agenteschat/client";
import { workspaceAppColor } from "@agenteschat/client/lib/workspace-app-cards";
import {
  type Asked,
  asksNothing,
  isOwnAccount,
  type LendingHand,
  type LendRow,
  lendingTitle,
  THE_VIEW,
  useLendingAsked,
  useLendingHand,
  useOnceSo,
} from "@agenteschat/client/lib/workspace-app-lending";
import {
  AppMark,
  ApprovalCard,
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogFooter,
  Icon,
  Locked,
  Notice,
  Select,
} from "@agenteschat/ui";
import { type ReactNode, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingPage } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useOpenAppPage } from "@/hooks/useOpenAppPage";
import { softBreaks } from "@/lib/soft-breaks";
import { ConnectAccount } from "./ConnectAccount";
import "./reach-request.css";

type App = { id: string; name: string };

/**
 * Before an app's page opens: what it asks of the person's own (ADR 0409 §8). It is ours, not the app's: no code of the
 * app runs yet, and what it says of the app is text. `onDone`: they answered, and the page may open.
 */
export function LendingCard({ app, onDone }: { app: App; onDone: () => void }) {
  const { org } = useOrg();
  const openPage = useOpenAppPage(org.id, app.id);
  const { asked, error, refetch } = useLendingAsked(org.id, app.id);
  const nothing = asked !== undefined && asksNothing(asked);
  useOnceSo(nothing, onDone);
  if (!asked)
    return error ? (
      <div className="app-page__state">
        <ErrorState error={error} onRetry={refetch} />
      </div>
    ) : (
      <div className="app-page__wait">
        <LoadingPage />
      </div>
    );
  return nothing ? null : (
    <Card
      app={app}
      asked={asked}
      onDone={(at) => {
        onDone();
        // Where they sign in to what they just let the app hold.
        if (at) openPage(at);
      }}
    />
  );
}

function Card({ app, asked, onDone }: { app: App; asked: Asked; onDone: (at?: string | null) => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const hand = useLendingHand(t, org.id, app, asked, onDone);
  // Given meanwhile, as they came back from signing in or on another device: there is nothing left to ask.
  useOnceSo(hand.settled && !hand.connecting && !hand.busy, () => onDone(hand.signsAt));
  return (
    <div className="app-page__card">
      <ApprovalCard
        wide
        status="waiting"
        avatar={<AppMark color={workspaceAppColor(app.id)} name={app.name} size={20} />}
        who={t("workspaceApps.oneOf")}
        title={softBreaks(lendingTitle(t, app.name, asked), "._")}
        action={<Rows app={app} hand={hand} />}
        actions={<Buttons hand={hand} size="sm" />}
      />
      <Connecting app={app} hand={hand} />
    </div>
  );
}

/**
 * The same over the page, from its strip, from the page itself and from the person's settings. `only`: the one account, or
 * `THE_VIEW`.
 */
export function LendingDialog({ app, only, onClose }: { app: App; only?: string; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { asked, error, refetch } = useLendingAsked(org.id, app.id, only);
  const nothing = asked !== undefined && asksNothing(asked);
  useOnceSo(nothing, onClose);
  if (asked && !nothing) return <Over app={app} asked={asked} onClose={onClose} />;
  return error && !asked ? (
    <Asking title={t("workspaceApps.lending.view.both", { app: app.name })} onClose={onClose}>
      <DialogBody>
        <ErrorState error={error} onRetry={refetch} />
      </DialogBody>
    </Asking>
  ) : null;
}

function Over({ app, asked, onClose }: { app: App; asked: Asked; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const openPage = useOpenAppPage(org.id, app.id);
  const hand = useLendingHand(t, org.id, app, asked, (at) => {
    onClose();
    if (at) openPage(at);
  });
  // One dialog at a time: an account's own takes its place.
  if (hand.connecting) return <Connecting app={app} hand={hand} />;
  return (
    <Asking title={lendingTitle(t, app.name, asked)} onClose={onClose}>
      <DialogBody>
        <Rows app={app} hand={hand} />
      </DialogBody>
      <DialogFooter>
        <Buttons hand={hand} last />
      </DialogFooter>
    </Asking>
  );
}

type AskingProps = { title: string; onClose: () => void; children: ReactNode };
function Asking({ title, onClose, children }: AskingProps) {
  const { t } = useTranslation();
  return (
    <Dialog open onOpenChange={(on) => !on && onClose()} title={softBreaks(title, "._")} closeLabel={t("common.close")}>
      {children}
    </Dialog>
  );
}

/** What a page's own button opens for an account it names: the question, of one's own not lent yet, or its dialog. */
export function ConnectOrLend({ app, account, onClose }: { app: App; account: string; onClose: () => void }) {
  const { org } = useOrg();
  const { data, error } = useWorkspaceAppAccounts(org.id, app.id);
  const [asks, setAsks] = useState<boolean | null>(null);
  const its = data?.find((one) => one.account === account);
  // As it was when it was opened: the answer changes how it stands.
  if (asks === null && (data || error)) setAsks(Boolean(its && isOwnAccount(its) && its.state === "not_connected"));
  if (asks === null) return null;
  return asks ? (
    <LendingDialog app={app} only={account} onClose={onClose} />
  ) : (
    <ConnectAccount app={app} account={account} onClose={onClose} />
  );
}

const Connecting = ({ app, hand }: { app: App; hand: LendingHand }) =>
  hand.connecting && (
    <ConnectAccount
      key={hand.connecting.account}
      app={app}
      account={hand.connecting.account}
      away={hand.connecting.away}
      onClose={hand.left}
      onDone={hand.connected}
    />
  );

/** `last`: at the end of a dialog, where the one that goes on closes the row. */
function Buttons({ hand, size, last }: { hand: LendingHand; size?: "sm"; last?: boolean }) {
  const { t } = useTranslation();
  const allow = (
    <Button
      key="allow"
      size={size}
      variant="primary"
      disabled={hand.count === 0 || hand.busy}
      loading={hand.busy}
      onClick={() => void hand.allow()}
    >
      {t("workspaceApps.lending.allow")}
    </Button>
  );
  const no = (
    <Button key="no" size={size} disabled={hand.busy} onClick={hand.notNow}>
      {t("talkAsk.notNow")}
    </Button>
  );
  return last ? [no, allow] : [allow, no];
}

function Rows({ app, hand }: { app: App; hand: LendingHand }) {
  return (
    <Locked when={hand.busy}>
      <div className="wa-reach">
        <ul className="wa-reach__list">
          {hand.rows.map((row) => (
            <Row key={row.id} app={app} row={row} hand={hand} />
          ))}
        </ul>
        {hand.failed && (
          <Notice tone="danger" icon="alert">
            {hand.failed}
          </Notice>
        )}
      </div>
    </Locked>
  );
}

function Row({ app, row, hand }: { app: App; row: LendRow; hand: LendingHand }) {
  const { t } = useTranslation();
  const box = useId();
  const { id, title, lines, boxed, on, away, history } = row;
  return (
    <li className="wa-reach__piece" data-off={!on || undefined} data-choice="">
      <span className="wa-reach__box">
        {boxed ? (
          <Checkbox id={box} checked={on} onCheckedChange={(tick) => hand.tick(id, tick)} />
        ) : (
          <Icon name={id === THE_VIEW ? "eye" : "key"} size={16} tone="muted" />
        )}
      </span>
      <div className="wa-reach__text">
        <div className="wa-reach__line ac-actline">
          <span className="wa-reach__title">
            {boxed ? <label htmlFor={box}>{softBreaks(title, "._")}</label> : softBreaks(title, "._")}
          </span>
          <Select
            size="sm"
            aria-label={t("workspaceApps.lending.when", { app: app.name, account: title })}
            value={away ? "away" : "inUse"}
            disabled={!on}
            options={(["inUse", "away"] as const).map((value) => ({
              value,
              label: t(`workspaceApps.lending.${value}`),
            }))}
            onValueChange={(value) => hand.choose(id, value === "away")}
          />
        </div>
        {history !== null && (
          <div className="wa-reach__picks">
            <Select
              size="sm"
              aria-label={t("workspaceApps.reach.howFar", { label: title })}
              value={history ? "history" : "fromNow"}
              disabled={!on}
              options={(["fromNow", "history"] as const).map((value) => ({
                value,
                label: t(`workspaceApps.reach.${value}`),
              }))}
              onValueChange={(value) => hand.readHistory(value === "history")}
            />
          </div>
        )}
        {lines.map((line) => (
          <p key={line} className="wa-reach__note">
            {softBreaks(line, "._")}
          </p>
        ))}
      </div>
    </li>
  );
}
