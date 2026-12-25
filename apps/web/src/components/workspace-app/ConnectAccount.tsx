import { APP_ACCOUNT_KEY_CHARS } from "@agenteschat/adapters/app-guards";
import type { WorkspaceAppSignInOutcome } from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import {
  type AccountFieldInHand,
  type AccountForm,
  type AccountInHand,
  accountAct,
  accountIs,
  accountLine,
  accountTitle,
  accountWhy,
  checkText,
  fieldHint,
  fieldLabel,
  heldLines,
  useAccountForm,
  useAccountToFill,
} from "@agenteschat/client/lib/workspace-app-accounts";
import { signInEnd, signsIn } from "@agenteschat/client/lib/workspace-app-sign-in";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import {
  Button,
  Card,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FormStack,
  Input,
  Locked,
  Notice,
  SearchSelect,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { Fragment, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePicker } from "@/components/artifacts/Upload";
import { useOrg } from "@/components/org-context";
import { useOpenAppPage } from "@/hooks/useOpenAppPage";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { AskFor } from "./AskFor";
import { SignInAccount } from "./SignInAccount";
import "./connect-account.css";

/**
 * The product's one dialog for an account a Workspace app uses (ADR 0408 §7), opened from the app's manage page, its card
 * in the chat and its own page: whoever may connect it fills it in, anyone else reads how it stands and whom to ask. What
 * is typed goes from here to the server, and through no frame. A name the app has no account of shows nothing. `outcome`:
 * they are back from signing in at its service. `away`: their own account, lent also when they are away. `of`: which one of
 * many of a kind, by the app's name for it. Many that people fill in, opened without it, get one more.
 */
export function ConnectAccount({
  app,
  account: name,
  of,
  outcome,
  away,
  onClose,
  onDone,
}: {
  app: { id: string; name: string };
  account: string;
  of?: string;
  outcome?: WorkspaceAppSignInOutcome;
  away?: boolean;
  onClose: () => void;
  /** Closed once it is connected. */
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const { account, error, isFetching } = useAccountToFill(org.id, app.id, name, of);
  // Just approved: what was read before says it can't be connected yet.
  const waits = isFetching && !account?.mayConnect;
  const gone = !waits && !account;
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    if (!gone) return;
    if (error) toast.show(errorText(t, error), "error");
    close.current();
  }, [gone, error, t, toast]);
  if (waits || !account) return null;
  return <Opened {...{ app, account, outcome, away, onClose }} onDone={onDone ?? onClose} />;
}

type Shown = {
  app: { id: string; name: string };
  account: AccountInHand;
  outcome?: WorkspaceAppSignInOutcome;
  away?: boolean;
  onClose: () => void;
};

function Opened({ onDone, ...shown }: Shown & { onDone: () => void }) {
  // As it was opened: one they fill in stays theirs to finish, whatever anyone else does meanwhile.
  const [fills] = useState(shown.account.mayConnect);
  if (!fills) return <Look {...shown} />;
  const { account } = shown;
  if (account.held) return <OnPage {...shown} onDone={onDone} />;
  return signsIn(account) ? (
    <SignInAccount {...shown} account={account} onDone={onDone} />
  ) : (
    <Fill {...shown} onDone={onDone} />
  );
}

/** How an account stands, for whoever may not connect it. */
function Look({ app, account, outcome, onClose }: Shown) {
  const { t } = useTranslation();
  const end = outcome && account.signIn ? signInEnd(t, outcome, account.signIn.host) : null;
  const why = end?.text ?? accountWhy(t, account);
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={softBreaks(account.account, "._")}
      description={softBreaks(accountLine(t, app.name, account), "._")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogBody>
        <Notice icon={account.state === "connected" ? "check" : "alert"} title={accountIs(t, account)}>
          {why ?? (account.approved ? null : t("workspaceApps.accounts.waits"))}
        </Notice>
      </DialogBody>
      <DialogFooter note={!account.ask && !account.mayDisconnect ? t("workspaceApps.reach.askManager") : undefined}>
        {account.ask ? <AskFor ask={account.ask} /> : <Button onClick={onClose}>{t("common.close")}</Button>}
      </DialogFooter>
    </Dialog>
  );
}

/** One the app signs in to by itself (ADR 0408 §8): there is nothing to fill in here, and a page of the app's asks the rest. */
function OnPage({ app, account, onClose, onDone }: Shown & { onDone: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const openPage = useOpenAppPage(org.id, app.id);
  const act = accountAct(account);
  const why = accountWhy(t, account);
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={softBreaks(t(`workspaceApps.accounts.title.${act}`, { account: account.account }), "._")}
      description={softBreaks(accountLine(t, app.name, account), "._")}
      closeLabel={t("common.close")}
      size="sm"
    >
      <DialogBody>
        <Notice icon={account.state === "connected" ? "check" : "alert"} title={accountIs(t, account)}>
          {/* The app's own words end as it wrote them, so what follows starts a line. */}
          {why && (
            <>
              {softBreaks(why, "._")}
              <br />
            </>
          )}
          {t("workspaceApps.accounts.onPage")}
        </Notice>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          onClick={() => {
            onDone();
            openPage(account.held?.at ?? null);
          }}
        >
          {t("workspaceApps.accounts.openPage")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

function Fill({ app, account, away, onClose, onDone }: Shown & { onDone: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const id = useId();
  const hand = useAccountForm(t, org.id, app.id, account, away);
  const { form, done, failed, busy, count, total, asRows } = hand;
  // What it was opened for: it is connected by the time that worked.
  const [act] = useState(() => accountAct(account));
  const why = accountWhy(t, account);
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && (done ? onDone() : onClose())}
      title={softBreaks(accountTitle(t, account, act), "._")}
      description={softBreaks(accountLine(t, app.name, account), "._")}
      closeLabel={t("common.close")}
      unsaved={hand.isChanged && !done}
    >
      {done || !form ? (
        <>
          <DialogBody>
            <Notice
              icon={(done ?? account).state === "connected" ? "check" : "alert"}
              iconTone={done ? "ok" : undefined}
            >
              {accountIs(t, done ?? account)}
            </Notice>
          </DialogBody>
          <DialogFooter>
            <Button variant="primary" onClick={done ? onDone : onClose}>
              {t(done ? "connectFlow.done.ok" : "common.close")}
            </Button>
          </DialogFooter>
        </>
      ) : (
        <>
          <DialogBody>
            <Locked when={busy}>
              <form
                id={id}
                onSubmit={(event) => {
                  event.preventDefault();
                  // From a dialog over a card: the card is no form of its own, but what holds it may be.
                  event.stopPropagation();
                  if (hand.ready && !busy) void hand.connect();
                }}
              >
                <FormStack>
                  {why && (
                    <Notice tone="warn" icon="alert">
                      {why}
                    </Notice>
                  )}
                  {hand.called && (
                    <Field
                      label={t("workspaceApps.accounts.name")}
                      hint={{
                        name: t("common.about", { label: t("workspaceApps.accounts.name") }),
                        text: t("workspaceApps.accounts.nameHint"),
                      }}
                    >
                      <Input
                        value={hand.called.value}
                        autoComplete="off"
                        spellCheck={false}
                        maxLength={APP_ACCOUNT_KEY_CHARS}
                        onChange={(event) => hand.called?.set(event.target.value)}
                      />
                    </Field>
                  )}
                  {hand.items.length > 0 && <FillAll hand={hand} />}
                  {asRows ? (
                    <Card>
                      <SettingRows>
                        {hand.fields.map((field) => (
                          <FieldRow key={field.name} field={field} hand={hand} />
                        ))}
                      </SettingRows>
                    </Card>
                  ) : (
                    hand.fields.map((field) => <NewField key={field.name} field={field} hand={hand} />)
                  )}
                  {failed && (
                    <Notice tone="danger" icon="alert">
                      {failed.check ? checkText(t, failed.check) : failed.error}
                      {failed.check?.said && <span className="wa-account__said">{failed.check.said}</span>}
                    </Notice>
                  )}
                </FormStack>
              </form>
            </Locked>
          </DialogBody>
          <DialogFooter note={t("workspaceApps.accounts.set", { count, total })}>
            <Button onClick={onClose}>{t("common.cancel")}</Button>
            {failed?.check && (
              <Button
                variant="ghost"
                loading={hand.unchecked}
                disabled={busy || !hand.ready}
                onClick={() => void hand.connectUnchecked()}
              >
                {t("workspaceApps.accounts.without")}
              </Button>
            )}
            <Button
              type="submit"
              form={id}
              variant="primary"
              loading={busy && !hand.unchecked}
              disabled={busy || !hand.ready}
            >
              {failed && hand.ready ? t("common.retry") : t(`workspaceApps.accounts.act.${act}`)}
            </Button>
          </DialogFooter>
        </>
      )}
    </Dialog>
  );
}

/** Every field one Vault item can fill, at once. */
function FillAll({ hand }: { hand: AccountForm }) {
  const { t } = useTranslation();
  return (
    <ItemSelect
      label={t("workspaceApps.accounts.fill")}
      items={hand.items}
      value={undefined}
      onPick={(item) => hand.fill(item)}
    />
  );
}

type Item = AccountFieldInHand["items"][number];
function ItemSelect({
  id,
  label,
  of,
  items,
  value,
  onPick,
}: {
  /** Its own beside a field, whose label names the field. */
  id?: string;
  label: string;
  /** The field it is for. */
  of?: string;
  items: Item[];
  value: Item | undefined;
  onPick: (item: Item) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  return (
    <SearchSelect
      id={id}
      aria-label={of ? `${label}: ${of}` : label}
      placeholder={label}
      value={value?.id}
      options={items.map((item) => ({
        value: item.id,
        label: item.title,
        description: item.username ?? undefined,
        group: item.personal ? t("vault.tab.personal") : t(modeKey(org, "vault.tab.team")),
      }))}
      onValueChange={(id) => {
        const item = items.find((one) => one.id === id);
        if (item) onPick(item);
      }}
      labels={{
        search: t("vault.list.search"),
        searchPlaceholder: t("vault.list.search"),
        list: label,
      }}
    />
  );
}

/** What a field is to hold: typed, or a Vault item picked beside it. */
function FieldBox({ field, hand, label }: { field: AccountFieldInHand; hand: AccountForm; label?: string }) {
  const { t } = useTranslation();
  const beside = useId();
  const { name, item, items, value, kind } = field;
  const pick = (
    <ItemSelect
      id={item ? undefined : beside}
      label={t("workspaceApps.accounts.use")}
      of={fieldLabel(field)}
      items={items}
      value={item ?? undefined}
      onPick={(one) => hand.use(name, one)}
    />
  );
  return (
    <span className="wa-account__box">
      {item ? (
        <>
          {pick}
          <Button variant="ghost" onClick={() => hand.use(name, null)}>
            {t("workspaceApps.accounts.typeIt")}
          </Button>
        </>
      ) : (
        <>
          <Input
            type={kind === "secret" ? "password" : "text"}
            value={value}
            aria-label={label}
            autoComplete={kind === "secret" ? "new-password" : "off"}
            spellCheck={false}
            data-1p-ignore
            onChange={(event) => hand.type(name, event.target.value)}
            onPaste={(event) => {
              // A key of many lines, which a field of one line would join into another key.
              const text = event.clipboardData.getData("text/plain").trim();
              if (!text.includes("\n")) return;
              event.preventDefault();
              hand.type(name, text);
            }}
          />
          {items.length > 0 && pick}
        </>
      )}
    </span>
  );
}

/** A certificate's file, its name once it is picked, and the password that opens it. */
function CertificateBox({
  field,
  hand,
  label,
  inRow,
}: {
  field: AccountFieldInHand;
  hand: AccountForm;
  label: string;
  /** Under a row, which says the field's name and the file's already. */
  inRow?: boolean;
}) {
  const { t } = useTranslation();
  const { name, file, value } = field;
  const picker = useFilePicker({
    label,
    accept: ".pfx,.p12",
    onFiles: ([one]) => {
      if (one) void hand.pickFile(name, { name: one.name, size: one.size, base64: () => base64Of(one) });
    },
  });
  const act = t(file ? "plugins.flow.changeFile" : "plugins.flow.chooseFile");
  const choose = (
    <span className="wa-account__box">
      {file && !inRow && <Input readOnly value={file} aria-label={label} />}
      <Button icon={file ? undefined : "upload"} aria-label={`${act}: ${label}`} onClick={picker.open}>
        {act}
      </Button>
    </span>
  );
  return (
    <>
      {picker.input}
      {inRow ? (
        choose
      ) : (
        <Field label={softBreaks(label, "._")} example={t("workspaceApps.accounts.signs")} group>
          {choose}
        </Field>
      )}
      <Field label={t("workspaceApps.accounts.filePassword")}>
        <Input
          type="password"
          value={value}
          autoComplete="new-password"
          data-1p-ignore
          onChange={(event) => hand.typePassword(name, event.target.value)}
        />
      </Field>
    </>
  );
}
async function base64Of(file: File): Promise<string> {
  let bytes = "";
  for (const byte of new Uint8Array(await file.arrayBuffer())) bytes += String.fromCharCode(byte);
  return btoa(bytes);
}

function NewField({ field, hand }: { field: AccountFieldInHand; hand: AccountForm }) {
  const { t } = useTranslation();
  const label = fieldLabel(field);
  if (field.kind === "certificate") return <CertificateBox field={field} hand={hand} label={label} />;
  return (
    <Field
      label={softBreaks(label, "._")}
      hint={fieldHint(t, field)}
      labelAside={field.readable && <span className="wa-account__reads">{t("workspaceApps.accounts.readable")}</span>}
    >
      <FieldBox field={field} hand={hand} />
    </Field>
  );
}

/** A field of an account filled in before: what it holds, and its box once it is to hold something else. */
function FieldRow({ field, hand }: { field: AccountFieldInHand; hand: AccountForm }) {
  const { t, i18n } = useTranslation();
  const { name, kind, kept, readable } = field;
  const label = fieldLabel(field);
  const isOpen = hand.open === name;
  const act = isOpen ? "keep" : "change";
  const box =
    kind === "certificate" ? (
      <FormStack>
        <CertificateBox field={field} hand={hand} label={label} inRow />
      </FormStack>
    ) : (
      <FieldBox field={field} hand={hand} label={label} />
    );
  return (
    <SettingRow
      title={softBreaks(label, "._")}
      hint={fieldHint(t, field)}
      status={
        <>
          {heldLines(t, i18n.language, field).map((line, at) => (
            <Fragment key={line}>
              {at > 0 && <br />}
              {line}
            </Fragment>
          ))}
          {readable && (
            <>
              <br />
              {t("workspaceApps.accounts.readable")}
            </>
          )}
        </>
      }
      under={isOpen ? box : undefined}
    >
      {(!isOpen || kept) && (
        <Button
          size="sm"
          aria-label={`${t(`workspaceApps.accounts.${act}`)}: ${label}`}
          onClick={() => {
            if (isOpen) hand.type(name, "");
            hand.setOpen(isOpen ? null : name);
          }}
        >
          {t(`workspaceApps.accounts.${act}`)}
        </Button>
      )}
    </SettingRow>
  );
}
