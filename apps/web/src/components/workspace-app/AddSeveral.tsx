import type { WorkspaceAppAccount } from "@agenteschat/client";
import {
  type AddingSeveral,
  emptyCsv,
  type SeveralFailed,
  type SeveralRow,
  type SeveralSoFar,
  useAddSeveral,
} from "@agenteschat/client/lib/workspace-app-accounts-several";
import {
  Button,
  Card,
  Dialog,
  DialogBody,
  DialogFooter,
  Disclosure,
  Field,
  FillBar,
  FormStack,
  Input,
  Notice,
  SettingRow,
  SettingRows,
} from "@agenteschat/ui";
import { Fragment, useState } from "react";
import { useTranslation } from "react-i18next";
import { fileSaver } from "@/components/artifacts/fileSaver";
import { useFilePicker } from "@/components/artifacts/Upload";
import { useOrg } from "@/components/org-context";
import { useLeaveGuard } from "@/lib/leave-guard";
import { softBreaks } from "@/lib/soft-breaks";
import "./connect-account.css";

/** How many more lines of the file each press shows. */
const ROWS_SHOWN = 50;

/**
 * "Add several" (ADR 0408 §7): the accounts of a collection from a CSV file and the certificates it names. The files go
 * straight to the server; the dialog reads none of them, and says of each line that wasn't connected why.
 */
export function AddSeveral({
  app,
  account,
  onClose,
}: {
  app: { id: string; name: string };
  account: WorkspaceAppAccount;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const hand = useAddSeveral(t, org.id, app.id, account);
  const { soFar, isGoing, stopped } = hand;
  useLeaveGuard(isGoing);
  return (
    <Dialog
      open
      // While it goes, only Stop ends it: a stray press would leave the rest of the file out.
      onOpenChange={(on) => !on && !isGoing && onClose()}
      title={softBreaks(t("workspaceApps.accounts.several.title", { account: account.account }), "._")}
      description={t("workspaceApps.accounts.several.line")}
      closeLabel={isGoing ? undefined : t("common.close")}
    >
      <DialogBody>
        <FormStack>
          {soFar ? <SoFar soFar={soFar} isGoing={isGoing} /> : <Files hand={hand} account={account.account} />}
          {stopped && (
            <Notice tone="danger" icon="alert">
              {stopped}
            </Notice>
          )}
        </FormStack>
      </DialogBody>
      {isGoing ? (
        <DialogFooter note={t("workspaceApps.accounts.several.stays")}>
          <Button onClick={hand.stop}>{t("workspaceApps.listeners.act.stop")}</Button>
        </DialogFooter>
      ) : soFar ? (
        <DialogFooter>
          <Button onClick={hand.again}>{t("workspaceApps.accounts.several.again")}</Button>
          <Button variant="primary" onClick={onClose}>
            {t("connectFlow.done.ok")}
          </Button>
        </DialogFooter>
      ) : (
        <DialogFooter>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button variant="primary" disabled={!hand.csv} onClick={() => void hand.start()}>
            {t("workspaceApps.accounts.several.add")}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  );
}

/** The columns of the file, the empty one to fill in, and the files once they are filled in. */
function Files({ hand, account }: { hand: AddingSeveral; account: string }) {
  const { t, i18n } = useTranslation();
  const { columns, takesFiles, csv, certificates } = hand;
  const words = (key: "columns" | "file" | "certificates") => t(`workspaceApps.accounts.several.${key}`);
  const save = () => {
    const url = URL.createObjectURL(new Blob([emptyCsv(columns, i18n.language)], { type: "text/csv" }));
    fileSaver.save(url, `${account}.csv`);
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  };
  return (
    <>
      <Field
        label={words("columns")}
        group
        example={[
          t("workspaceApps.accounts.several.columnsHint"),
          ...(takesFiles ? [t("workspaceApps.accounts.several.columnsFiles")] : []),
        ].map((line, i) => (
          <Fragment key={line}>
            {i > 0 && <br />}
            {line}
          </Fragment>
        ))}
      >
        <ul className="wa-several__columns">
          {columns.map((title) => (
            <li key={title}>
              <code className="ac-inlinecode">{softBreaks(title, "._")}</code>
            </li>
          ))}
        </ul>
        <Button icon="download" onClick={save}>
          {t("workspaceApps.accounts.several.empty")}
        </Button>
      </Field>
      <Pick
        label={words("file")}
        accept=".csv,text/csv"
        picked={csv?.name}
        onFiles={([one]) => one && hand.pickCsv(one)}
      />
      {takesFiles && (
        <Pick
          label={words("certificates")}
          accept=".pfx,.p12"
          multiple
          picked={
            certificates.length > 1
              ? t("workspaceApps.accounts.several.files", { count: certificates.length })
              : certificates[0]?.name
          }
          example={t("workspaceApps.accounts.several.certificatesHint")}
          onFiles={hand.pickCertificates}
        />
      )}
    </>
  );
}

function Pick({
  label,
  accept,
  multiple,
  picked,
  example,
  onFiles,
}: {
  label: string;
  accept: string;
  multiple?: boolean;
  /** What is picked, in words. */
  picked: string | undefined;
  example?: string;
  onFiles: (files: File[]) => void;
}) {
  const { t } = useTranslation();
  const picker = useFilePicker({ label, accept, multiple, onFiles });
  const act = t(picked ? "plugins.flow.changeFile" : "plugins.flow.chooseFile");
  return (
    <Field label={label} example={example} group>
      <span className="wa-account__box">
        {picker.input}
        {picked && <Input readOnly value={picked} aria-label={label} />}
        <Button icon={picked ? undefined : "upload"} aria-label={`${act}: ${label}`} onClick={picker.open}>
          {act}
        </Button>
      </span>
    </Field>
  );
}

/** How far it is, what came of it, the lines that weren't connected and, folded, the ones that were there already. */
function SoFar({ soFar, isGoing }: { soFar: SeveralSoFar; isGoing: boolean }) {
  const { t } = useTranslation();
  const { total, connected, unchecked, had, failed, unnamed } = soFar;
  const done = connected + had.length + failed.length;
  const count = (key: "failed" | "left" | "unchecked" | "unnamed", many: number) =>
    many > 0 ? [t(`workspaceApps.accounts.several.${key}`, { count: many })] : [];
  const lines = [
    ...(connected > 0 ? [t("workspaceApps.accounts.many", { count: connected })] : []),
    ...count("failed", failed.length),
    ...(isGoing || total === null ? [] : count("left", total - done)),
    ...count("unchecked", unchecked),
    ...count("unnamed", unnamed),
  ];
  const words =
    total === null
      ? t("workspaceApps.accounts.several.reading")
      : t("workspaceApps.accounts.several.done", { done, total });
  return (
    <>
      {isGoing && (
        <FillBar
          value={total === null ? null : done}
          max={total ?? 1}
          label={total === null ? words : t("workspaceApps.accounts.several.open")}
          valueText={words}
        >
          {words}
        </FillBar>
      )}
      {lines.length > 0 && (
        <ul className="wa-several__counts" aria-live={isGoing ? "off" : "polite"}>
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
      {failed.length > 0 && (
        <div className="wa-account__many">
          <Rows rows={failed} />
          {!isGoing && <p className="wa-account__count">{t("workspaceApps.accounts.several.mend")}</p>}
        </div>
      )}
      {had.length > 0 && (
        <Disclosure summary={t("workspaceApps.accounts.several.had", { count: had.length })}>
          <Rows rows={had} />
        </Disclosure>
      )}
    </>
  );
}

/** Lines of the file, each by its name and its place there, with why it wasn't connected. */
function Rows({ rows }: { rows: readonly (SeveralRow & Partial<SeveralFailed>)[] }) {
  const { t } = useTranslation();
  const [shown, setShown] = useState(ROWS_SHOWN);
  return (
    <div className="wa-account__many">
      <Card>
        <SettingRows>
          {rows.slice(0, shown).map(({ row, key, why, said }) => (
            <SettingRow
              key={row}
              title={softBreaks(key || t("workspaceApps.accounts.several.noName"), "._")}
              value={t("workspaceApps.accounts.several.row", { row })}
              status={
                why && (
                  <>
                    {why}
                    {said && <span className="wa-account__said">{softBreaks(said, "._")}</span>}
                  </>
                )
              }
            />
          ))}
        </SettingRows>
      </Card>
      {rows.length > shown && <Button onClick={() => setShown(shown + ROWS_SHOWN)}>{t("drive.loadMore")}</Button>}
    </div>
  );
}
