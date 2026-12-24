import {
  ApiError,
  useSaveSignInClient,
  useSignInClients,
  type WorkspaceAppSignInClient,
  type WorkspaceAppSignInPaste,
} from "@agenteschat/client";
import { errorText } from "@agenteschat/client/lib/errors";
import { joinNames } from "@agenteschat/client/lib/format";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FormStack,
  HintLine,
  Input,
  Locked,
  Notice,
  RadioCard,
  RadioGroup,
} from "@agenteschat/ui";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { CommandBlock } from "@/components/machine-bits";
import { useOrg } from "@/components/org-context";
import { softBreaks } from "@/lib/soft-breaks";
import "./sign-in.css";

type Whose = keyof WorkspaceAppSignInPaste;
interface Props {
  service: { host: string; tokenHost: string; scopes: string[] };
  /** Left out: `saved` is changed where it is. */
  paste?: WorkspaceAppSignInPaste;
  app?: { id: string; name: string };
  /** The account of that app it is for. */
  of?: string;
  from?: Whose;
  saved?: WorkspaceAppSignInClient;
  onSaved: () => void;
  onClose: () => void;
}

/**
 * A Sign-in client a person created at an outside service, pasted once for every app of the workspace that signs in there
 * or for one app alone (ADR 0408 §6). Its return address is its own and never changes. Its secret goes in and nobody reads
 * it back. Another client ID in the place of one that accounts work with says how many stop, and waits for another press.
 */
export function SignInClientForm(props: Props) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const { service, paste, saved, onClose } = props;
  const list = useSignInClients(org.id, !saved);
  const [whose, setWhose] = useState<Whose>(props.from ?? "workspace");
  const at = paste?.[whose];
  const existing = saved ?? list.data?.clients.find(({ id }) => id === at?.id);
  const target = at ?? saved;
  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={softBreaks(t("workspaceApps.clients.for", { host: service.host }), "._")}
      description={softBreaks(t("workspaceApps.clients.line", { host: service.host }), "._")}
      closeLabel={t("common.close")}
    >
      {!target || (!saved && !list.data) ? (
        <DialogBody>
          {/* Never an empty form in its place: what is saved already would be written over. */}
          {list.error ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <LoadingList count={3} />
          )}
        </DialogBody>
      ) : (
        <Form
          key={target.id}
          {...props}
          id={target.id}
          returnUrl={target.returnUrl}
          existing={existing}
          whose={whose}
          onWhose={setWhose}
        />
      )}
    </Dialog>
  );
}

function Form({
  service,
  paste,
  app,
  of,
  id,
  returnUrl,
  existing,
  whose,
  onWhose,
  onSaved,
  onClose,
}: Props & {
  id: string;
  returnUrl: string;
  existing: WorkspaceAppSignInClient | undefined;
  whose: Whose;
  onWhose: (whose: Whose) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const form = useId();
  const save = useSaveSignInClient(org.id);
  const [clientId, setClientId] = useState(existing?.clientId ?? "");
  const [secret, setSecret] = useState("");
  const [touched, setTouched] = useState(false);
  /** The accounts another client ID stops, as the server counts them. */
  const [stops, setStops] = useState<{ accounts: number; apps: string[] } | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const { host, tokenHost, scopes } = service;
  const isSame = existing?.clientId === clientId.trim();
  const again = () => {
    setStops(null);
    setFailed(null);
  };
  const submit = async () => {
    setTouched(true);
    if (clientId.trim() === "") return;
    setFailed(null);
    try {
      await save.mutateAsync({
        id,
        clientId: clientId.trim(),
        ...(secret.trim() ? { secret: secret.trim() } : isSame ? {} : { secret: null }),
        ...(app && of ? { of: { app: app.id, account: of } } : {}),
        ...(stops ? { accounts: stops.accounts } : {}),
      });
      onSaved();
    } catch (error) {
      const { code, params } = error instanceof ApiError ? error : { code: "", params: undefined };
      if (code === "workspace_app.sign_in_client_in_use" && typeof params?.accounts === "number")
        setStops({ accounts: params.accounts, apps: Array.isArray(params.apps) ? params.apps.map(String) : [] });
      else setFailed(errorText(t, error));
    }
  };
  const about = (label: string) => t("common.about", { label });
  return (
    <>
      <DialogBody>
        <Locked when={save.isPending}>
          <form
            id={form}
            onSubmit={(event) => {
              event.preventDefault();
              event.stopPropagation();
              if (!save.isPending) void submit();
            }}
          >
            <FormStack>
              {paste && app && (
                <Field group label={t("workspaceApps.clients.whose")}>
                  <RadioGroup
                    className="wa-sign-in__whose"
                    aria-label={t("workspaceApps.clients.whose")}
                    value={whose}
                    onValueChange={onWhose}
                  >
                    {(["workspace", "app"] as const).map((one) => (
                      <RadioCard
                        key={one}
                        value={one}
                        id={`${form}-${one}`}
                        checked={whose === one}
                        title={
                          one === "app"
                            ? softBreaks(t("workspaceApps.clients.only", { app: app.name }), "._")
                            : t("workspaceApps.clients.all")
                        }
                      />
                    ))}
                  </RadioGroup>
                </Field>
              )}
              {/* A value to copy, not a field to fill: labelled like one, as tall as its words. */}
              <div className="wa-sign-in__copy">
                <HintLine
                  className="ac-field__label"
                  name={about(t("workspaceApps.clients.returnUrl"))}
                  hint={t("workspaceApps.clients.returnHint", { host })}
                >
                  {t("workspaceApps.clients.returnUrl")}
                </HintLine>
                <CommandBlock command={returnUrl} labelled />
              </div>
              <Scopes
                scopes={[...new Set([...(existing?.scopes ?? []), ...scopes])]}
                label={t("workspaceApps.clients.scopes")}
                hint={{ name: about(t("workspaceApps.clients.scopes")), text: t("workspaceApps.clients.scopesHint") }}
              />
              <Field
                label={t("workspaceApps.clients.id")}
                error={touched && clientId.trim() === "" ? t("workspaceApps.clients.idMissing") : undefined}
              >
                <Input
                  value={clientId}
                  autoComplete="off"
                  spellCheck={false}
                  data-1p-ignore
                  onChange={(event) => {
                    setClientId(event.target.value);
                    again();
                  }}
                />
              </Field>
              <Field
                label={t("workspaceApps.clients.secret")}
                hint={{
                  name: about(t("workspaceApps.clients.secret")),
                  text: t("workspaceApps.clients.secretHint", { host: tokenHost }),
                }}
                example={existing?.hasSecret && isSame ? t("workspaceApps.clients.secretSaved") : undefined}
              >
                <Input
                  type="password"
                  value={secret}
                  autoComplete="new-password"
                  spellCheck={false}
                  data-1p-ignore
                  onChange={(event) => {
                    setSecret(event.target.value);
                    setFailed(null);
                  }}
                />
              </Field>
              {tokenHost !== host && (
                <Notice icon="alert">
                  {softBreaks(t("workspaceApps.clients.elsewhere", { host, tokenHost }), "._")}
                </Notice>
              )}
              {stops && (
                <div ref={bring} className="wa-sign-in__outcome">
                  <Notice tone="warn" icon="alert">
                    {t("workspaceApps.clients.replacing", { count: stops.accounts, apps: joinNames(stops.apps, t) })}
                  </Notice>
                </div>
              )}
              {failed && (
                <div ref={bring} className="wa-sign-in__outcome">
                  <Notice tone="danger" icon="alert">
                    {softBreaks(failed, "._")}
                  </Notice>
                </div>
              )}
            </FormStack>
          </form>
        </Locked>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          type="submit"
          form={form}
          variant={stops ? "danger" : "primary"}
          loading={save.isPending}
          disabled={save.isPending}
        >
          {t(stops ? "workspaceApps.clients.replace" : "common.save")}
        </Button>
      </DialogFooter>
    </>
  );
}

/** What the press came to is read before the next press: the form is longer than a small screen. */
const bring = (what: HTMLElement | null) => what?.scrollIntoView?.({ block: "nearest" });

/** What the apps ask of a service, each in the service's own words. */
export function Scopes({
  scopes,
  label,
  hint,
}: {
  scopes: string[];
  label: string;
  hint?: { name: string; text: string };
}) {
  const { t } = useTranslation();
  return (
    <Field group label={label} hint={hint}>
      {scopes.length === 0 ? (
        <p className="wa-sign-in__with">{t("workspaceApps.signIn.noScopes")}</p>
      ) : (
        <ul className="wa-sign-in__scopes">
          {scopes.map((scope) => (
            <li key={scope}>
              <code className="ac-inlinecode">{softBreaks(scope, "./:_-")}</code>
            </li>
          ))}
        </ul>
      )}
    </Field>
  );
}
