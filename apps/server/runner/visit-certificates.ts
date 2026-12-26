import { execFile, spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import type { EventEmitter } from "node:events";
import { accessSync, constants, readdirSync, statfsSync } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";
import type { VisitCertificateFile } from "@agenteschat/adapters/visits";
import { RunnerError } from "./errors";

/**
 * The certificate that a Visit's Chrome shows (ADR 0411 §9), with its key: on this computer for the length of the Visit, in
 * a store of its own in a folder made for it, which that Chrome alone is told of. The folder is in memory where the computer
 * has such a place, and goes with the Visit; what a runner that was killed left goes as the next one starts.
 *
 * Only an app's own OS user has one (`runAppWorker`): on a person's account any program of theirs could read it.
 */

/** Of Debian's `libnss3-tools`: what makes the store that Chrome reads on Linux. */
const PROGRAMS = ["certutil", "pk12util"] as const;
export const CERTIFICATE_PACKAGE = "libnss3-tools";
export const canKeepCertificates = () => PROGRAMS.every((name) => Bun.which(name) !== null);
const IMPORT_MS = 20_000;

/** `statfs` of a tmpfs. */
const TMPFS = 0x01021994;
const MEMORY = "/dev/shm";
function hasMemory(folder: string) {
  try {
    accessSync(folder, constants.W_OK);
    return statfsSync(folder).type === TMPFS;
  } catch {
    return false;
  }
}

/** Where the store of a Visit is, and what its Chrome finds it by. */
export interface CertificateStore {
  folder: string;
  /** Chrome's environment: a home of its own, where it reads the store, and its settings and caches where they were. */
  env: Record<string, string>;
}

export interface CertificateStoresOptions {
  /** The home of the app's OS user. */
  home: string;
  log: (line: string) => void;
  /** Tests: a place in memory, or none. */
  memory?: string | null;
}

export class CertificateStores {
  private readonly place: string;
  /** What each folder of this home's begins with, so that the next runner of it finds what this one left. */
  private readonly named: string;

  constructor(private readonly opts: CertificateStoresOptions) {
    const { home, memory = MEMORY } = opts;
    const own = createHash("sha256").update(path.resolve(home)).digest("hex").slice(0, 16);
    this.place = memory !== null && hasMemory(memory) ? memory : home;
    this.named = `agentes-visit-certificate-${own}-`;
  }

  /** The folders there are, of this home's Visits. */
  all(): string[] {
    try {
      const names = readdirSync(this.place).filter((name) => name.startsWith(this.named));
      return names.map((name) => path.join(this.place, name));
    } catch {
      return [];
    }
  }
  /** What an earlier run left goes, once its browsers are closed. */
  async clear() {
    await Promise.all(this.all().map((folder) => this.drop(folder)));
  }

  /** Names the folder of one, before anything of it is there. */
  newFolder = () => path.join(this.place, `${this.named}${randomUUID()}`);

  /** Makes the store in `folder`, with this one certificate in it. */
  async make(folder: string, { file, password }: VisitCertificateFile): Promise<CertificateStore> {
    // The same place for every version of Chrome: older ones look nowhere else, newer ones look here first.
    const store = path.join(folder, ".pki", "nssdb");
    await mkdir(store, { recursive: true, mode: 0o700 });
    await run("certutil", ["-N", "-d", `sql:${store}`, "--empty-password"], folder);
    const packed = path.join(folder, "packed.p12");
    try {
      await writeFile(packed, Buffer.from(file, "base64"), { mode: 0o600 });
      await run("pk12util", ["-i", packed, "-d", `sql:${store}`, "-K", "", "-w", "/dev/stdin"], folder, password);
    } finally {
      await rm(packed, { force: true });
    }
    const { env } = process;
    const home = env.HOME ?? this.opts.home;
    return {
      folder,
      env: {
        ...(env as Record<string, string>),
        HOME: folder,
        XDG_DATA_HOME: path.join(folder, ".local", "share"),
        XDG_CONFIG_HOME: env.XDG_CONFIG_HOME ?? path.join(home, ".config"),
        XDG_CACHE_HOME: env.XDG_CACHE_HOME ?? path.join(home, ".cache"),
      },
    };
  }

  async drop(folder: string) {
    await rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch((error: unknown) =>
      this.opts.log(`the certificate of a Visit stayed: ${error instanceof Error ? error.message : error}`),
    );
  }
}

/**
 * Runs one of them, with `line` to read. Through `cat`: the program opens what it reads by name, which a socket hasn't, and
 * what it reads is a password that belongs in no argument and no file.
 */
function run(program: (typeof PROGRAMS)[number], args: string[], cwd: string, line = ""): Promise<void> {
  const failed = (why: string) =>
    new RunnerError("browser_unavailable", `The certificate couldn't be put in the browser: ${why}`);
  return new Promise((resolve, reject) => {
    const child = spawn("/bin/sh", ["-c", 'cat | "$0" "$@"', program, ...args], {
      ...{ cwd, timeout: IMPORT_MS, killSignal: "SIGKILL" as const },
      stdio: ["pipe", "ignore", "ignore"],
    });
    const events = child as unknown as EventEmitter;
    events.once("error", (error: Error) => reject(failed(error.message)));
    events.once("close", (code: number | null) =>
      code === 0
        ? resolve()
        : reject(failed(code === 127 ? `${CERTIFICATE_PACKAGE} is missing` : `${program} ${code}`)),
    );
    child.stdin?.on("error", () => {});
    child.stdin?.end(`${line}\n`);
  });
}

/** What Chrome is told to show, and to which addresses. */
export interface ShownCertificate {
  hosts: readonly string[];
  name: string | null;
}
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A profile's settings with Chrome's rules for this certificate and no other: one for each exact host and port, whose page
 * gets it with nobody asked. Every other page that asks for one waits for an answer nobody gives. Null: with none.
 * Chrome documents no such rule: `visit-certificates.test.ts` holds it on the versions there are.
 */
export function withCertificateRules(settings: Record<string, unknown>, shown: ShownCertificate | null) {
  const profile = isRecord(settings.profile) ? settings.profile : {};
  const content = isRecord(profile.content_settings) ? profile.content_settings : {};
  const { auto_select_certificate: had, ...others } = isRecord(content.exceptions) ? content.exceptions : {};
  if (!shown && had === undefined) return settings;
  const setting = { filters: [shown?.name ? { SUBJECT: { CN: shown.name } } : {}] };
  const rules = Object.fromEntries(
    (shown?.hosts ?? []).map((host) => [`https://${host.includes(":") ? host : `${host}:443`},*`, { setting }]),
  );
  const exceptions = shown ? { ...others, auto_select_certificate: rules } : others;
  return { ...settings, profile: { ...profile, content_settings: { ...content, exceptions } } };
}

/** After an install that failed, none is tried for so long. */
const RETRY_MS = 10 * 60_000;
export interface CertificateToolsOptions {
  log: (line: string) => void;
  now?: () => number;
  /** Tests: whether they are here, and what runs apt. */
  has?: () => boolean;
  install?: () => Promise<void>;
}
/**
 * Root's: has the programs of `PROGRAMS` here before an app's user needs them. A computer set up before there were
 * certificates gets them now, one install at a time, and one without apt says which package it lacks.
 */
export function certificateTools({
  log,
  now = Date.now,
  has = canKeepCertificates,
  install = apt,
}: CertificateToolsOptions) {
  let running: Promise<void> | null = null;
  let failedAt = Number.NEGATIVE_INFINITY;
  return async () => {
    if (has()) return;
    if (now() - failedAt >= RETRY_MS)
      running ??= install()
        .catch((error: unknown) => {
          log(`couldn't install ${CERTIFICATE_PACKAGE}: ${error instanceof Error ? error.message : error}`);
        })
        .finally(() => {
          running = null;
          if (!has()) failedAt = now();
        });
    await running;
    if (!has())
      throw new RunnerError(
        "browser_unavailable",
        `This computer shows no certificate on a page: install ${CERTIFICATE_PACKAGE} on it, then try again.`,
      );
  };
}
async function apt() {
  const asked = ["-qq", "-o", "DPkg::Lock::Timeout=600"];
  const env = { ...process.env, DEBIAN_FRONTEND: "noninteractive" };
  for (const what of [["update"], ["install", "-y", "--no-install-recommends", CERTIFICATE_PACKAGE]])
    await promisify(execFile)("/usr/bin/apt-get", [...asked, ...what], { env, timeout: 20 * 60_000 });
}
