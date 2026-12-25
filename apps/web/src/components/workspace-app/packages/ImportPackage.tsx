import type { WorkspaceAppPackageLook } from "@agenteschat/client";
import { formatBytes } from "@agenteschat/client/lib/files";
import { joinNames } from "@agenteschat/client/lib/format";
import { fileCount } from "@agenteschat/client/lib/workspace-app-manage";
import {
  declaredGroups,
  PACKAGE_STEPS,
  type PackageRefusal,
  SEPARATE_COPY,
  unservedPoints,
  useAppPackage,
} from "@agenteschat/client/lib/workspace-app-packages";
import {
  Button,
  Chip,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  FormStack,
  GroupHeading,
  Icon,
  Input,
  Locked,
  Notice,
  onScreenKeyboard,
  RadioCard,
  RadioGroup,
  Spinner,
  Steps,
} from "@agenteschat/ui";
import { useNavigate } from "@tanstack/react-router";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useFilePicker } from "@/components/artifacts/Upload";
import { useOrg } from "@/components/org-context";
import { useFileDrop } from "@/hooks/useFileDrop";
import { useLeaveGuard } from "@/lib/leave-guard";
import { softBreaks } from "@/lib/soft-breaks";
import { useToast } from "@/lib/toast";
import { PackageSource } from "./PackageSource";
import "../versions/versions.css";
import "./packages.css";

type Hand = ReturnType<typeof useAppPackage>;

/**
 * An app brought in from an App package (ADR 0403 §11), in three steps: the file, what the app built from it declares, and
 * where it goes. Nothing is kept before the last button, and what arrives has nothing approved.
 */
export function ImportPackage({ onClose }: { onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const navigate = useNavigate();
  const hand = useAppPackage(t, i18n.language, org.id);
  const { step, busy, seen, refusal } = hand;
  /** Reading its source, over the second step: the list of it (null) or one file. */
  const [reading, setReading] = useState<{ path: string | null } | null>(null);
  useLeaveGuard(busy);
  const picker = useFilePicker({
    label: t("workspaceApps.package.choose"),
    accept: ".zip,application/zip",
    onFiles: ([file]) => hand.choose(file),
  });
  // The button that led here is gone: whoever reads with the keyboard goes on from the step's name.
  const place = reading ? `source ${reading.path}` : step;
  const top = useRef<HTMLDivElement>(null);
  const before = useRef(place);
  useEffect(() => {
    if (before.current === place) return;
    before.current = place;
    top.current?.focus({ preventScroll: true });
  }, [place]);

  const keep = () =>
    hand.keep(({ app, version }, { text, problem }) => {
      toast.show(problem ?? text, problem ? "error" : undefined);
      onClose();
      void navigate({
        to: "/org/$orgId/app-versions/$app/$version",
        params: { orgId: org.id, app: app.handle, version },
      });
    });

  return (
    <Dialog
      open
      onOpenChange={(on) => !on && onClose()}
      title={t("workspaceApps.package.import")}
      closeLabel={t("common.close")}
      unsaved={busy || seen !== null}
      size="lg"
    >
      <DialogBody key={place}>
        <div ref={top} tabIndex={-1} className="app-pack">
          {reading && seen ? (
            <PackageSource files={seen.files} path={reading.path} onOpen={(path) => setReading({ path })} />
          ) : (
            <>
              <Steps
                current={PACKAGE_STEPS.indexOf(step) + 1}
                total={PACKAGE_STEPS.length}
                label={t("workspaceApps.package.stepOf", {
                  n: PACKAGE_STEPS.indexOf(step) + 1,
                  total: PACKAGE_STEPS.length,
                  step: t(`workspaceApps.package.steps.${step}`),
                })}
              />
              {step === "file" && <TheFile hand={hand} onChoose={picker.open} />}
              {step === "declares" && seen && <Declares hand={hand} seen={seen} />}
              {step === "where" && seen && <Where hand={hand} seen={seen} />}
            </>
          )}
          {picker.input}
        </div>
      </DialogBody>
      {reading ? (
        <DialogFooter>
          <Button onClick={() => setReading(reading.path === null ? null : { path: null })}>{t("common.back")}</Button>
        </DialogFooter>
      ) : step === "file" ? (
        <DialogFooter>
          <Button stops={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          {refusal && (
            <Button variant="primary" icon="upload" onClick={picker.open}>
              {t("workspaceApps.package.another")}
            </Button>
          )}
        </DialogFooter>
      ) : step === "declares" ? (
        <DialogFooter
          note={
            <Button variant="link" onClick={() => setReading({ path: null })}>
              {t("workspaceApps.package.readSource")}
            </Button>
          }
        >
          <Button onClick={picker.open}>{t("workspaceApps.package.another")}</Button>
          <Button variant="primary" onClick={() => hand.go("where")}>
            {t("workspaceApps.package.next")}
          </Button>
        </DialogFooter>
      ) : (
        <DialogFooter busyNote={busy ? t("workspaceApps.package.importing") : undefined} note="">
          {busy ? (
            <Button stops onClick={onClose}>
              {t("common.cancel")}
            </Button>
          ) : (
            <Button onClick={() => hand.go("declares")}>{t("common.back")}</Button>
          )}
          <Button variant="primary" loading={busy} disabled={!hand.ready} onClick={keep}>
            {t("workspaceApps.package.importIt")}
          </Button>
        </DialogFooter>
      )}
    </Dialog>
  );
}

function TheFile({ hand, onChoose }: { hand: Hand; onChoose: () => void }) {
  const { t } = useTranslation();
  const { file, busy, refusal } = hand;
  const drop = useFileDrop(([given]) => hand.choose(given), !busy);
  if (busy)
    return (
      <>
        <Chosen file={file} />
        <p role="status" className="app-pack__fact ac-iconline">
          <Spinner size={16} />
          <span>
            <b>{t("workspaceApps.package.building")}</b>
            <span className="app-ver__quiet">{t("workspaceApps.package.buildingLine")}</span>
          </span>
        </p>
      </>
    );
  if (refusal)
    return (
      <div className="app-pack__stack" {...drop.props}>
        <Chosen file={file} />
        <Refused refusal={refusal} />
      </div>
    );
  return (
    <div className="app-pack__drop" data-over={drop.over || undefined} {...drop.props}>
      <Icon name="upload" tone="muted" />
      <b>{t(`workspaceApps.package.${onScreenKeyboard() ? "steps.file" : "drop"}`)}</b>
      <span className="app-ver__quiet">{t("workspaceApps.package.dropLine")}</span>
      <Button onClick={onChoose}>{t("workspaceApps.package.choose")}</Button>
    </div>
  );
}

/** The file, by its own name, with what it says it is. */
function Chosen({ file, says }: { file: File | null; says?: WorkspaceAppPackageLook["says"] }) {
  const { t, i18n } = useTranslation();
  if (!file) return null;
  return (
    <p className="app-pack__fact ac-iconline">
      <Icon name="archive" size={16} tone="muted" />
      <span>
        <b>{softBreaks(file.name, "._-")}</b>
        <span className="app-ver__quiet">
          {says ? t("workspaceApps.package.says", says) : formatBytes(i18n.language, file.size)}
        </span>
      </span>
    </p>
  );
}

const Refused = ({ refusal: { text, lines } }: { refusal: PackageRefusal }) => {
  const { t } = useTranslation();
  return (
    <>
      <Notice tone="danger" icon="alert" title={t("workspaceApps.package.refused")}>
        {text}
      </Notice>
      {lines.length > 0 && (
        <ul className="app-pack__problems">
          {lines.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      )}
    </>
  );
};

function Fact({ title, line }: { title: ReactNode; line: ReactNode }) {
  return (
    <li className="app-pack__fact ac-iconline">
      <Icon name="check" size={16} tone="ok" />
      <span>
        <b>{title}</b>
        <span className="app-ver__quiet">{line}</span>
      </span>
    </li>
  );
}

function Declares({ hand: { file }, seen }: { hand: Hand; seen: WorkspaceAppPackageLook }) {
  const { t, i18n } = useTranslation();
  const { files, packages, packagesMore } = seen;
  const all = packages.length + packagesMore;
  const missing = unservedPoints(t, seen);
  return (
    <>
      <Chosen file={file} says={seen.says} />
      <ul className="app-pack__facts">
        <Fact
          title={t("workspaceApps.package.opened")}
          line={t("workspaceApps.package.openedLine", {
            files: fileCount(t, i18n.language, files.length),
            size: formatBytes(
              i18n.language,
              files.reduce((sum, { size }) => sum + size, 0),
            ),
          })}
        />
        <Fact
          title={t("workspaceApps.package.built")}
          line={
            all === 0 ? t("workspaceApps.package.noPackages") : t("workspaceApps.package.withPackages", { count: all })
          }
        />
      </ul>
      {missing.length > 0 && (
        <Notice tone="warn" icon="alert" title={t("workspaceApps.package.cantLive")}>
          {t("workspaceApps.package.cantLiveLine", {
            things: joinNames(
              missing.map(({ text }) => text),
              t,
            ),
          })}
        </Notice>
      )}
      <p className="app-pack__line">{t("workspaceApps.package.found")}</p>
      <p className="app-pack__line">{t("workspaceApps.package.unsigned")}</p>
      {declaredGroups(t, i18n.language, seen).map(({ key, title, points, more }) => (
        <section key={key}>
          <GroupHeading level={3} title={title} count={more ? undefined : points.length} />
          <ul className="app-pack__points">
            {points.map((point) => (
              <li key={point.key}>
                <span className="app-pack__point">
                  {softBreaks(point.text, "._/-")}
                  {point.anywhere && <Chip tone="waiting">{t("workspaceApps.reach.anywhere")}</Chip>}
                </span>
                {point.notes?.map((note) => (
                  <span key={note} className="app-ver__note">
                    {note}
                  </span>
                ))}
              </li>
            ))}
            {more && <li>{more}</li>}
          </ul>
        </section>
      ))}
    </>
  );
}

function Where({ hand, seen }: { hand: Hand; seen: WorkspaceAppPackageLook }) {
  const { t } = useTranslation();
  const { file, to, into, noCopy, refusal, busy } = hand;
  const id = useId();
  return (
    <Locked when={busy}>
      <FormStack>
        <Chosen file={file} says={seen.says} />
        {seen.yours.length > 0 && (
          <RadioGroup
            value={to}
            onValueChange={hand.pick}
            aria-label={t("workspaceApps.package.steps.where")}
            className="app-pack__stack"
          >
            {seen.yours.map((app) => (
              <RadioCard
                key={app.id}
                id={`${id}-${app.id}`}
                value={app.id}
                checked={to === app.id}
                title={t("workspaceApps.package.newVersion", { name: app.name })}
                description={t("workspaceApps.package.newVersionLine", { version: app.version + 1 })}
              />
            ))}
            <RadioCard
              id={`${id}-copy`}
              value={SEPARATE_COPY}
              checked={to === SEPARATE_COPY}
              disabled={noCopy !== null}
              title={t("workspaceApps.package.copy")}
              description={noCopy ?? t("workspaceApps.package.copyLine")}
            />
          </RadioGroup>
        )}
        {seen.yours.length === 0 && noCopy && (
          <Notice tone="danger" icon="alert">
            {noCopy}
          </Notice>
        )}
        {!into && !noCopy && (
          <Field
            label={t("workspaceApps.package.handle")}
            example={t("workspaceApps.package.handleExample", { example: seen.copy.handle })}
          >
            <Input
              value={hand.handle}
              onChange={(event) => hand.setHandle(event.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
            />
          </Field>
        )}
        {(into || !noCopy) && (
          <p className="app-pack__line">
            {into
              ? t("workspaceApps.package.arrivesVersion", { name: into.name })
              : t("workspaceApps.package.arrivesDraft")}
          </p>
        )}
        {refusal && <Refused refusal={refusal} />}
      </FormStack>
    </Locked>
  );
}
