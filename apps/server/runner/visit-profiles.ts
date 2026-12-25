import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { APP_VISIT_PROFILE_BYTES, APP_VISIT_PROFILES } from "@agenteschat/adapters/app-guards";
import { isObject } from "@agenteschat/adapters/machine-protocol";
import type { VisitProfile } from "@agenteschat/adapters/visits";

/**
 * The browser profiles that apps' Visits come back to (ADR 0411 §7), each a folder named here. Which client one is for
 * nobody can tell on this computer: the server names it by a digest of the app's own key (`isVisitProfileKey`).
 */

export interface VisitProfilesOptions {
  folder: string;
  log: (line: string) => void;
  now: () => number;
  /** Of one app. */
  keeps?: { profiles: number; bytes: number };
}
export interface KeptProfile {
  id: string;
  app: string;
  key: string;
  usedAt: number;
  bytes: number;
}

const KEEPS = { profiles: APP_VISIT_PROFILES, bytes: APP_VISIT_PROFILE_BYTES };
const inDatabase = (name: string) => ["", "-journal", "-wal", "-shm"].map((end) => name + end);
/**
 * What isn't kept with a profile: what Chrome can fetch or work out again, by far the most of its bytes, and what it notes
 * for itself of the pages it had open, with their addresses, all that was typed on them and the files they were given.
 */
const NOT_KEPT = [
  ...["Sessions", "Cache", "Code Cache", "GPUCache", "DawnGraphiteCache", "DawnWebGPUCache", "blob_storage"],
  ...["History", "Top Sites", "Favicons", "Network Action Predictor", "Web Data"].flatMap(inDatabase),
]
  .map((name) => path.join("Default", name))
  .concat("ShaderCache", "GrShaderCache", "GraphiteDawnCache", "segmentation_platform");

const why = (error: unknown) => (error instanceof Error ? error.message : String(error));
const gone = (folder: string) => rm(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

async function bytesIn(folder: string): Promise<number> {
  let bytes = 0;
  for (const one of await readdir(folder, { withFileTypes: true }).catch(() => [])) {
    const its = path.join(folder, one.name);
    bytes += one.isDirectory() ? await bytesIn(its) : ((await lstat(its).catch(() => null))?.size ?? 0);
  }
  return bytes;
}

export class VisitProfiles {
  private readonly kept = new Map<string, KeptProfile>();
  /** Those a Visit has open. */
  private readonly held = new Set<string>();
  private readonly keeps: { profiles: number; bytes: number };
  private saving: Promise<void> = Promise.resolve();

  constructor(private readonly opts: VisitProfilesOptions) {
    this.keeps = opts.keeps ?? KEEPS;
  }

  private get list() {
    return path.join(this.opts.folder, "profiles.json");
  }
  folderOf = ({ id }: Pick<KeptProfile, "id">) => path.join(this.opts.folder, id);

  /** What an earlier run kept. A folder that the list doesn't name belongs to nobody, and goes. */
  async load() {
    const { folder, log } = this.opts;
    const names: string[] = await readdir(folder).catch(() => []);
    if (names.length === 0) return;
    try {
      const listed: unknown = JSON.parse(await readFile(this.list, "utf8"));
      for (const one of Array.isArray(listed) ? listed : [])
        if (isObject(one) && names.includes(String(one.id)))
          this.kept.set(String(one.id), one as unknown as KeptProfile);
    } catch (error) {
      log(`the list of the apps' browser profiles can't be read, and they go: ${why(error)}`);
    }
    for (const name of names) if (name !== "profiles.json" && !this.kept.has(name)) await gone(path.join(folder, name));
  }

  /** An app's profile of this key, made now where there is none. Null: a Visit has it open. */
  async take(app: string, key: string): Promise<KeptProfile | null> {
    const known = this.find(app, { key });
    if (known && this.held.has(known.id)) return null;
    const profile = known ?? { id: randomUUID(), app, key, usedAt: 0, bytes: 0 };
    profile.usedAt = this.opts.now();
    this.kept.set(profile.id, profile);
    this.held.add(profile.id);
    const isNew = !known;
    try {
      if (isNew) await this.makeRoom(app);
      // Named before it is there: a runner that ends in between leaves no folder that nobody knows of.
      await this.save();
      await mkdir(this.folderOf(profile), { recursive: true, mode: 0o700 });
      // Its last browser may have been cut off with the runner.
      if (known) await this.tidy(profile);
    } catch (error) {
      this.held.delete(profile.id);
      throw error;
    }
    return profile;
  }

  private async tidy(profile: KeptProfile) {
    for (const one of NOT_KEPT) await gone(path.join(this.folderOf(profile), "profile", one)).catch(() => {});
  }

  /** Its Visit ended and its browser is gone. */
  async free(profile: KeptProfile) {
    if (this.kept.has(profile.id)) {
      const folder = this.folderOf(profile);
      await this.tidy(profile);
      profile.bytes = await bytesIn(folder);
      profile.usedAt = this.opts.now();
    }
    this.held.delete(profile.id);
    await this.makeRoom(profile.app);
    await this.save();
  }

  /** Of an app, the one used longest ago goes until the rest fits. One that is open stays. */
  private async makeRoom(app: string) {
    for (;;) {
      const its = this.of(app);
      const bytes = its.reduce((sum, one) => sum + one.bytes, 0);
      if (its.length <= this.keeps.profiles && bytes <= this.keeps.bytes) return;
      const oldest = its.filter(({ id }) => !this.held.has(id)).at(-1);
      if (!oldest) return;
      this.opts.log("a browser profile of an app went: it was the one used longest ago, past what an app may keep");
      await this.delete(oldest);
    }
  }

  /** An app's own, the last used first. */
  of = (app: string) => [...this.kept.values()].filter((one) => one.app === app).sort((a, b) => b.usedAt - a.usedAt);
  find = (app: string, by: { key: string } | { id: string }) =>
    this.of(app).find((one) => ("id" in by ? one.id === by.id : one.key === by.key));
  listed = (app: string): VisitProfile[] =>
    this.of(app).map(({ id, usedAt, bytes }) => ({ id, usedAt: new Date(usedAt).toISOString(), bytes }));

  /** From here on nobody finds it. Its folder goes too, once `closed`: the browser that had it open is gone. */
  async delete(profile: KeptProfile, closed: Promise<unknown> = Promise.resolve()) {
    this.kept.delete(profile.id);
    await this.save();
    await closed;
    await gone(this.folderOf(profile)).catch((error: unknown) =>
      this.opts.log(`the folder of a deleted browser profile stayed until the runner starts again: ${why(error)}`),
    );
  }

  /** One write after the other, whole each time. */
  private save(): Promise<void> {
    const write = async () => {
      await mkdir(this.opts.folder, { recursive: true, mode: 0o700 });
      await writeFile(`${this.list}.new`, JSON.stringify([...this.kept.values()]), { mode: 0o600 });
      await rename(`${this.list}.new`, this.list);
    };
    const saved = this.saving.catch(() => {}).then(write);
    this.saving = saved;
    return saved;
  }
}
