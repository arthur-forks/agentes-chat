/**
 * An app that arrives as an App package (ADR 0403 §11), as a person reads it before it is kept: the three steps of the
 * dialog, what the built app declares under headings, and where it goes. Everything said here is of what the server built
 * from the file. What the file says of itself is its name and Version alone, and is told as its own words.
 */
import { APP_PACKAGE_BYTES } from "@agenteschat/adapters/app-guards";
import type { TFunction } from "i18next";
import { useEffect, useRef, useState } from "react";
import { ApiError } from "../api/http";
import type {
  WorkspaceAppPackageKept,
  WorkspaceAppPackageLook,
  WorkspaceAppPackageRefused,
  WorkspaceAppVersionChange,
} from "../api/types";
import { useImportPackage, useLookAtPackage } from "../api/workspace-app-packages";
import { errorText } from "./errors";
import { buildLimitText } from "./workspace-app-cards";
import { notLiveText, pointOf, type VersionPoint, waitsPoints } from "./workspace-app-versions";

/** One thing it declares. `anywhere`: with it the app reaches any address, not one that is named. */
export interface DeclaredPoint extends VersionPoint {
  anywhere: boolean;
}
export interface DeclaredGroup {
  key: string;
  title: string;
  points: DeclaredPoint[];
  /** What is more of it than the points say. */
  more?: string;
}

/** The headings, in order, with what goes under each. After what the app is, what asks for more trust comes first. */
const GROUPS = [
  ["app", ["page"]],
  ["outside", ["host", "browser"]],
  ["account", ["account"]],
  ["webhook", ["webhook"]],
  ["itself", ["schedule", "listener", "durable"]],
  ["place", ["place", "view", "makes"]],
  ["tool", ["agent"]],
  ["tools", ["tool", "skill"]],
] as const satisfies readonly (readonly [string, readonly WorkspaceAppVersionChange["what"][]])[];

/**
 * All a built App package declares, under headings: the app's own name, whatever the file says it is, the App migrations
 * that make its tables, and its npm packages.
 */
export function declaredGroups(
  t: TFunction,
  locale: string,
  {
    app,
    declares,
    migrations,
    packages,
    packagesMore,
  }: Pick<WorkspaceAppPackageLook, "app" | "declares" | "migrations" | "packages" | "packagesMore">,
): DeclaredGroup[] {
  const titleOf = (key: (typeof GROUPS)[number][0]) =>
    key === "itself" || key === "tools" || key === "app"
      ? t(`workspaceApps.package.groups.${key}`)
      : t(`workspaceApps.reach.groups.${key}`);
  const groups: DeclaredGroup[] = GROUPS.map(([key, kinds]) => ({
    key,
    title: titleOf(key),
    points: declares
      .filter(({ what }) => (kinds as readonly string[]).includes(what))
      .map((one) => ({
        ...pointOf(t, locale, one, []),
        anywhere: one.what === "host" && one.name === null,
      })),
  }));
  const itself = (["name", "description"] as const).map((what) => ({
    ...pointOf(t, locale, { what, from: "", to: app[what] }, []),
    anywhere: false,
  }));
  groups[0]?.points.unshift(...itself);
  if (migrations > 0)
    groups.push({
      key: "data",
      title: t("workspaceApps.versions.data"),
      points: [{ key: "tables", text: t("workspaceApps.package.tables", { count: migrations }), anywhere: false }],
    });
  if (packages.length > 0)
    groups.push({
      key: "packages",
      title: t("workspaceApps.versions.packages"),
      points: packages.map(({ name, version }) => ({ key: name, text: `${name} ${version}`, anywhere: false })),
      ...(packagesMore > 0 ? { more: t("workspaceApps.versions.packagesMore", { count: packagesMore }) } : {}),
    });
  return groups.filter(({ points }) => points.length > 0);
}

/** What it asks for that apps can't be given yet, for which it doesn't go live. */
export const unservedPoints = (t: TFunction, { unserved }: Pick<WorkspaceAppPackageLook, "unserved">) =>
  waitsPoints(t, unserved);

/** Why nothing was kept: a sentence, and what is wrong in the source, each line for whoever wrote it. */
export interface PackageRefusal {
  text: string;
  lines: string[];
}
function refusalOf(t: TFunction, { problems }: WorkspaceAppPackageRefused): PackageRefusal {
  const limit = problems.find((problem) => problem.limit)?.limit;
  return {
    text: limit ? buildLimitText(t, limit) : t("chat.workspaceApp.codeErrors"),
    lines: problems.map(({ file, line, text }) => {
      const at = file && (line === undefined ? file : `${file}:${line}`);
      return at ? `${at}: ${text}` : text;
    }),
  };
}

export const PACKAGE_STEPS = ["file", "declares", "where"] as const;
/** The choice of an app of its own, beside the ids of the apps it may be the next Version of. */
export const SEPARATE_COPY = "copy";

const wasCanceled = (error: unknown) => error instanceof Error && error.name === "AbortError";

/**
 * A person's hand on an App package they import. The server builds it twice, once to show it and once to keep it, for it
 * keeps nothing in between; leaving, or choosing another file, stops the build that runs.
 */
export function useAppPackage(t: TFunction, locale: string, orgId: string) {
  const look = useLookAtPackage(orgId);
  const bring = useImportPackage(orgId);
  const [step, setStep] = useState<(typeof PACKAGE_STEPS)[number]>("file");
  const [file, setFile] = useState<File | null>(null);
  const [seen, setSeen] = useState<WorkspaceAppPackageLook | null>(null);
  const [refusal, setRefusal] = useState<PackageRefusal | null>(null);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [handle, setHandle] = useState("");
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  /** One build at a time: `then` hears how it ended unless it was stopped meanwhile. */
  const build = async <T>(
    run: (signal: AbortSignal) => Promise<T | WorkspaceAppPackageRefused>,
    then: (answer: T) => void,
  ) => {
    running.current?.abort();
    const mine = new AbortController();
    running.current = mine;
    setRefusal(null);
    setBusy(true);
    try {
      const answer = await run(mine.signal);
      if (mine.signal.aborted) return;
      if (typeof answer === "object" && answer !== null && "problems" in answer) setRefusal(refusalOf(t, answer));
      else then(answer as T);
    } catch (error) {
      if (mine.signal.aborted || wasCanceled(error)) return;
      setRefusal({ text: errorText(t, error, locale), lines: [] });
    } finally {
      if (running.current === mine) setBusy(false);
    }
  };

  // Of whoever has none, or can have no other, there is one way for it to go.
  const yours = seen?.yours ?? [];
  const noCopy = seen?.copy.refusal ?? null;
  const to = picked ?? (noCopy && yours[0] ? yours[0].id : SEPARATE_COPY);
  const into = yours.find(({ id }) => id === to) ?? null;

  const choose = (given: File | undefined) => {
    if (!given) return;
    setFile(given);
    setSeen(null);
    setPicked(null);
    setStep("file");
    if (given.size > APP_PACKAGE_BYTES) {
      running.current?.abort();
      setBusy(false);
      setRefusal({ text: t("errors.workspaceApps.packageTooLarge"), lines: [] });
      return;
    }
    void build(
      (signal) => look.mutateAsync({ file: given, signal }),
      (answer: WorkspaceAppPackageLook) => {
        setSeen(answer);
        setHandle(answer.copy.handle);
        setStep("declares");
      },
    );
  };

  return {
    step,
    file,
    seen,
    refusal,
    /** It is being built: to be shown in the first step, to be kept in the last. */
    busy,
    choose,
    /** Another file in place of one that was refused. */
    again: () => {
      setFile(null);
      setRefusal(null);
    },
    go: (next: "declares" | "where") => {
      setRefusal(null);
      setStep(next);
    },
    to,
    /** The app of theirs it is to be the next Version of. */
    into,
    pick: (one: string) => {
      setRefusal(null);
      setPicked(one);
    },
    handle,
    setHandle,
    /** Why they can have no other app now. */
    noCopy: noCopy && errorText(t, new ApiError(409, noCopy.code, noCopy.message, noCopy.params), locale),
    /** Whether there is a way for it to go, and all that it needs is given. */
    ready: into !== null || (noCopy === null && handle.trim() !== ""),
    /** `kept` hears what arrived, in words, with why it isn't live where that went wrong. */
    keep: (kept: (app: WorkspaceAppPackageKept, said: { text: string; problem: string | null }) => void) => {
      if (!file) return;
      const where = into ? { into: into.id } : { handle: handle.trim() };
      void build(
        (signal) => bring.mutateAsync({ file, to: where, signal }),
        (answer: WorkspaceAppPackageKept) => {
          const { app, version, problem } = answer;
          kept(answer, {
            text: into
              ? t("workspaceApps.package.importedVersion", { name: app.name, version })
              : t("workspaceApps.package.imported", { name: app.name }),
            problem: problem ? notLiveText(t, problem) : null,
          });
        },
      );
    },
  };
}
